import { app, BrowserWindow, dialog, ipcMain, Menu, nativeImage, shell, Tray } from 'electron';
import http from 'node:http';
import { ChildProcess, execFile, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ClaudeStatusServer } from './claudeStatus';
import { discover, Divoom, LCD_COUNT } from './divoom';
import { defaultLight, LightConfig, LightController } from './light';

const ROOT = path.join(__dirname, '..', '..');
const WIDGET_DIR = path.join(ROOT, 'widgets');
const CONFIG_FILE = path.join(ROOT, 'config.json');

interface ScreenConfig {
  widget: string | null;
  font?: string;
  options: Record<string, string | number | boolean>;
}
interface Config {
  deviceIp: string;
  devicePort: number;
  brightness: number;
  live: boolean;
  claudePort: number;
  screens: ScreenConfig[];
  /** Umgebungslicht; fehlt, bis die App die Einstellung einmal vom Gerät gelesen hat. */
  light?: LightConfig;
}

function defaultConfig(): Config {
  return {
    deviceIp: '',
    devicePort: 9000,
    brightness: 80,
    live: true,
    claudePort: 47800,
    screens: Array.from({ length: LCD_COUNT }, () => ({ widget: null, options: {} })),
  };
}

function loadConfig(): Config {
  const cfg = defaultConfig();
  try {
    Object.assign(cfg, JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8')));
  } catch {
    /* erste Ausführung */
  }
  while (cfg.screens.length < LCD_COUNT) cfg.screens.push({ widget: null, options: {} });
  return cfg;
}

/** Protokoll der Starts und Abstürze (start.log), hilfreich bei Problemen mit dem Autostart. */
const START_LOG = path.join(ROOT, 'start.log');
function logStart(text: string): void {
  try {
    fs.appendFileSync(START_LOG, `${new Date().toLocaleString('de-DE')} ${text}
`);
  } catch { /* nicht kritisch */ }
}
logStart(`Start ${process.argv.slice(1).join(' ')}`);
process.on('uncaughtException', (e) => { logStart(`Fehler: ${e.stack ?? e}`); console.error(e); });

let config = loadConfig();
let divoom = new Divoom(config.deviceIp, config.devicePort);
let win: BrowserWindow | null = null;
let tray: Tray | null = null;
let quitting = false;

function saveConfig(next: Config): void {
  // Die Oberfläche kennt das Licht evtl. noch nicht (liest es erst nach dem Start) – dann nicht verlieren
  if (!next.light && config.light) next.light = config.light;
  config = next;
  fs.writeFileSync(CONFIG_FILE, JSON.stringify(config, null, 2));
  if (divoom.ip !== config.deviceIp || divoom.port !== config.devicePort) {
    divoom = new Divoom(config.deviceIp, config.devicePort);
  }
  light.update();
}

function readWidgets(): { id: string; source: string }[] {
  try {
    return fs
      .readdirSync(WIDGET_DIR)
      .filter((f) => f.endsWith('.js'))
      .sort()
      .map((f) => ({ id: f.replace(/\.js$/, ''), source: fs.readFileSync(path.join(WIDGET_DIR, f), 'utf8') }));
  } catch {
    return [];
  }
}

function send(channel: string, payload: unknown): void {
  if (win && !win.isDestroyed()) win.webContents.send(channel, payload);
}

// CPU-Last aus zwei Messungen
let lastCpu = os.cpus().map((c) => c.times);
const lastFetch = new Map<string, number>();

function git(dir: string, args: string[], timeout = 8000): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile('git', args, { cwd: dir, timeout, windowsHide: true, env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } },
      (err, stdout) => (err ? reject(err) : resolve(String(stdout).trim())));
  });
}

/** Stand eines lokalen Repos: Name, letzter Commit, ausgehende/eingehende Commits, geänderte Dateien. */
async function gitInfo(dir: string, fetchMinutes: number) {
  const top = await git(dir, ['rev-parse', '--show-toplevel']);
  const remote = await git(top, ['remote', 'get-url', 'origin']).catch(() => '');
  const m = remote.match(/[:/]([^/:]+)\/([^/]+?)(?:\.git)?\/?$/);
  // eingehende Commits sieht man erst nach einem fetch – gedrosselt, im Hintergrund
  let fetchError = '';
  if (remote && fetchMinutes > 0 && Date.now() - (lastFetch.get(top) ?? 0) > fetchMinutes * 60000) {
    lastFetch.set(top, Date.now());
    await git(top, ['fetch', '--quiet'], 20000).catch((e) => { fetchError = String(e.message ?? e).split('\n')[0]; });
  }
  const branch = await git(top, ['rev-parse', '--abbrev-ref', 'HEAD']).catch(() => '');
  const log = await git(top, ['log', '-1', '--format=%h%x1f%ct%x1f%an%x1f%s']).catch(() => '');
  const [hash = '', time = '0', author = '', subject = ''] = log.split('\x1f');
  const counts = await git(top, ['rev-list', '--left-right', '--count', 'HEAD...@{upstream}']).catch(() => '');
  const [ahead, behind] = counts ? counts.split(/\s+/).map(Number) : [null, null];
  const dirty = (await git(top, ['status', '--porcelain']).catch(() => '')).split('\n').filter(Boolean).length;
  return {
    name: m ? m[2] : path.basename(top), owner: m ? m[1] : '', remote, branch,
    hash, time: Number(time) * 1000, author, subject, ahead, behind, dirty, fetchError,
  };
}

interface Temps {
  cpu: number | null; cpuSource: string; gpu: number | null; gpuName: string;
  gpuLoad: number | null; gpuFan: number | null; gpuPower: number | null; updatedAt: number;
}
let temps: Temps = { cpu: null, cpuSource: '', gpu: null, gpuName: '', gpuLoad: null, gpuFan: null, gpuPower: null, updatedAt: 0 };
let tempsProc: ChildProcess | null = null;

/** Startet beim ersten Bedarf scripts/temps.ps1 und liefert jeweils die zuletzt gemeldeten Werte. */
function readTemps(): Temps {
  if (!tempsProc) {
    const script = path.join(ROOT, 'scripts', 'temps.ps1');
    tempsProc = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', script], {
      windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'],
    });
    let rest = '';
    tempsProc.stdout!.on('data', (chunk) => {
      const lines = (rest + chunk).split(/\r?\n/);
      rest = lines.pop() ?? '';
      for (const line of lines) {
        try {
          const o = JSON.parse(line);
          const num = (v: unknown) => (v == null || !Number.isFinite(Number(v)) ? null : Number(v));
          const g = typeof o.gpu === 'string' ? o.gpu.split(',').map((x: string) => x.trim()) : [];
          temps = {
            cpu: num(o.cpu), cpuSource: String(o.cpuSource ?? ''),
            gpuName: g[0] ?? '', gpu: num(g[1]), gpuLoad: num(g[2]), gpuFan: num(g[3]), gpuPower: num(g[4]),
            updatedAt: Date.now(),
          };
        } catch { /* unvollständige Zeile */ }
      }
    });
    tempsProc.on('exit', () => { tempsProc = null; });
  }
  return temps;
}

function sysInfo() {
  const now = os.cpus().map((c) => c.times);
  let idle = 0;
  let total = 0;
  now.forEach((t, i) => {
    const p = lastCpu[i] ?? t;
    idle += t.idle - p.idle;
    total += t.user + t.nice + t.sys + t.irq + t.idle - (p.user + p.nice + p.sys + p.irq + p.idle);
  });
  lastCpu = now;
  return {
    cpu: total > 0 ? 1 - idle / total : 0,
    memUsed: os.totalmem() - os.freemem(),
    memTotal: os.totalmem(),
  };
}

// Installierte Schriftarten (für die Auswahl pro Screen); bis die Liste da ist, gilt eine kleine Grundauswahl.
let fonts = ['Segoe UI', 'Arial', 'Verdana', 'Tahoma', 'Consolas', 'Courier New', 'Georgia', 'Impact'];
function loadFonts(): void {
  execFile(
    'powershell.exe',
    ['-NoProfile', '-Command', '[Console]::OutputEncoding=[Text.Encoding]::UTF8; Add-Type -AssemblyName System.Drawing; (New-Object System.Drawing.Text.InstalledFontCollection).Families | ForEach-Object { $_.Name }'],
    { windowsHide: true },
    (err, stdout) => {
      const list = stdout.split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
      if (err || !list.length) return;
      fonts = list;
      send('fonts', fonts);
    },
  );
}

// --- Animationen: Die App kodiert ein GIF und stellt es im LAN bereit; das Gerät holt es sich ab. ---
const { GIFEncoder, quantize, applyPalette } = require('gifenc');
const MEDIA_PORT = 47801;
// Größere GIFs spielt das Gerät nicht zuverlässig ab, sehr große lassen es abstürzen.
const MAX_GIF_BYTES = 3.8 * 1024 * 1024;
const media = new Map<string, Buffer>();
/** Wartende Uploads: wird aufgelöst, sobald das Gerät die Datei vollständig abgeholt hat. */
const fetched = new Map<string, () => void>();

function lanIp(): string | undefined {
  const prefix = config.deviceIp.split('.').slice(0, 3).join('.');
  const all = Object.values(os.networkInterfaces()).flat().filter((n) => n && n.family === 'IPv4' && !n.internal);
  return (all.find((n) => n!.address.startsWith(prefix + '.')) ?? all[0])?.address;
}

function startMediaServer(): void {
  http
    .createServer((req, res) => {
      const data = media.get((req.url ?? '').replace(/^\/m\//, ''));
      if (!data) {
        res.writeHead(404).end();
        return;
      }
      const name = (req.url ?? '').replace(/^\/m\//, '');
      const t = Date.now();
      res.on('close', () => {
        console.log(`[medien] ${name} abgeholt (${Date.now() - t} ms${res.writableFinished ? '' : ', abgebrochen'})`);
        if (res.writableFinished) fetched.get(name)?.();
      });
      res.writeHead(200, { 'Content-Type': 'image/gif', 'Content-Length': data.length }).end(data);
    })
    .on('error', (e) => console.error('[medien] Server-Fehler:', e.message))
    .listen(MEDIA_PORT, '0.0.0.0');
}

function encodeGif(frames: Uint8Array[], delays: number[], size: number): Buffer {
  const gif = GIFEncoder();
  frames.forEach((rgba, i) => {
    const palette = quantize(rgba, 256);
    gif.writeFrame(applyPalette(rgba, palette), size, size, { palette, delay: delays[i] });
  });
  gif.finish();
  return Buffer.from(gif.bytes());
}

const light = new LightController(() => divoom, () => config.light, (text) => send('light', text));
const claude = new ClaudeStatusServer((s) => { send('claude', s); light.setClaude(s); });

/** Mit --hidden (so startet der Autostart) bleibt das Fenster zu, die App sitzt nur im Infobereich. */
const START_HIDDEN = process.argv.includes('--hidden');
/**
 * Autostart über eine Verknüpfung im Autostart-Ordner: dieselbe electron.exe mit dem Projektordner, ohne Fenster.
 * (Der Registry-Eintrag von app.setLoginItemSettings wurde von Windows nicht zuverlässig ausgeführt.)
 */
const APP_NAME = "MightY's Times Gate";
const STARTUP_DIR = path.join(app.getPath('appData'), 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Startup');
const STARTUP_LINK = path.join(STARTUP_DIR, `${APP_NAME}.lnk`);

/** Kopie von electron.exe mit dem App-Namen als Beschreibung (npm run make-exe) – so heißt die App im Task-Manager. */
const NAMED_EXE = path.join(path.dirname(process.execPath), `${APP_NAME}.exe`);

function autostartEnabled(): boolean {
  return fs.existsSync(STARTUP_LINK);
}
function setAutostart(on: boolean): void {
  if (on) {
    shell.writeShortcutLink(STARTUP_LINK, {
      target: fs.existsSync(NAMED_EXE) ? NAMED_EXE : process.execPath,
      args: `"${ROOT}" --hidden`,
      cwd: ROOT,
      description: APP_NAME,
    });
  } else {
    fs.rmSync(STARTUP_LINK, { force: true });
  }
  console.log(`[autostart] ${on ? 'eingeschaltet' : 'ausgeschaltet'}`);
}

const ICON_FILE = path.join(ROOT, 'assets', 'icon.ico');

function createWindow(): void {
  win = new BrowserWindow({
    show: !START_HIDDEN,
    width: 1120,
    height: 780,
    minWidth: 1120,
    minHeight: 780, // die Video-Einstellungen sind die längste Spalte
    title: APP_NAME,
    icon: ICON_FILE,
    backgroundColor: '#15161a',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, '..', 'preload.js'),
      backgroundThrottling: false, // Widgets laufen auch bei verstecktem Fenster weiter
    },
  });
  win.loadFile(path.join(ROOT, 'src', 'renderer', 'index.html'));
  win.webContents.on('console-message', (e) => {
    if (e.level === 'warning' || e.level === 'error') console.error(`[fenster] ${e.message}`);
  });
  // Minimieren legt das Fenster in den Infobereich statt in die Taskleiste
  win.on('minimize', () => win?.hide());
  win.on('close', (e) => {
    if (!quitting) {
      e.preventDefault();
      win?.hide(); // läuft im Tray weiter
    }
  });
}

function createTray(): void {
  const size = 16;
  const buf = Buffer.alloc(size * size * 4);
  for (let i = 0; i < size * size; i++) {
    const x = i % size;
    const y = (i / size) | 0;
    const on = x % 3 !== 2 && y > 2 && y < 13; // fünf kleine "Screens"
    buf.set(on ? [0x30, 0x90, 0xff, 0xff] : [0, 0, 0, 0], i * 4); // BGRA
  }
  const icon = nativeImage.createFromPath(ICON_FILE);
  tray = new Tray(icon.isEmpty() ? nativeImage.createFromBitmap(buf, { width: size, height: size }) : icon);
  tray.setToolTip(APP_NAME);
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: 'Öffnen', click: () => win?.show() },
      {
        label: 'Mit Windows starten',
        type: 'checkbox',
        checked: autostartEnabled(),
        click: (item) => setAutostart(item.checked),
      },
      { label: 'Beenden', click: () => { quitting = true; app.quit(); } },
    ]),
  );
  tray.on('click', () => win?.show());
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => win?.show());
  app.on('before-quit', () => { quitting = true; tempsProc?.kill(); });

  app.whenReady().then(() => {
    ipcMain.handle('getState', () => ({ config, widgets: readWidgets(), claude: claude.status, fonts }));
    ipcMain.handle('saveConfig', (_e, next: Config) => saveConfig(next));
    // Lichteinstellung für die Oberfläche; beim ersten Mal vom Gerät übernommen
    ipcMain.handle('lightInit', async () => {
      if (!config.light) {
        const l = defaultLight();
        try {
          const d = await light.read();
          l.an = d.OnOff !== 0;
          l.helligkeit = Number(d.Brightness ?? l.helligkeit);
          l.farbe = String(d.Color ?? l.farbe).toLowerCase();
          l.farbwechsel = d.ColorCycle === 1;
          l.effekt = Number(d.LightList?.[d.SelectLightIndex ?? 0]?.SelectEffect ?? 0);
        } catch (e: any) {
          return { light: null, status: `Licht: ${e.message ?? e}` };
        }
        saveConfig({ ...config, light: l });
      }
      return { light: config.light, status: light.status };
    });
    ipcMain.handle('sendFrame', async (_e, lcd: number, jpeg: string) => {
      const t = Date.now();
      try {
        await divoom.sendFrame(lcd, jpeg);
        console.log(`[divoom] Screen ${lcd + 1} gesendet (${Date.now() - t} ms)`);
        return { ok: true, ms: Date.now() - t };
      } catch (e: any) {
        console.error(`[divoom] Screen ${lcd + 1}: ${e.message}`);
        return { ok: false, ms: Date.now() - t, error: String(e.message) };
      }
    });
    ipcMain.handle('playAnimation', async (_e, lcd: number, frames: Uint8Array[], delays: number[], syncWith?: number, offset = 0) => {
      const t = Date.now();
      try {
        const ip = lanIp();
        if (!ip) throw new Error('keine eigene Netzwerkadresse gefunden');
        const gif = encodeGif(frames, delays, 128);
        if (gif.length > MAX_GIF_BYTES) {
          throw new Error(`Animation zu groß (${(gif.length / 1048576).toFixed(1)} MB, Grenze 3,8 MB) – Dauer oder Bilder/s verringern`);
        }
        for (const key of media.keys()) if (key.startsWith(`s${lcd}-`)) media.delete(key);
        const name = `s${lcd}-${Date.now()}.gif`;
        media.set(name, gif);
        const downloaded = new Promise<boolean>((resolve) => {
          fetched.set(name, () => resolve(true));
          setTimeout(() => resolve(false), 30000);
        });
        if (syncWith) {
          // Zweite Hälfte eines Zwei-Screen-Videos: genau ein Vielfaches der Schleifenlänge nach der ersten
          // starten, dann laufen beide Screens im Gleichtakt.
          const loop = delays.reduce((a, b) => a + b, 0);
          // offset: von Hand eingestellter Versatz (positiv = diese Hälfte startet später)
          const wait = ((((loop - ((Date.now() - syncWith) % loop)) + offset) % loop) + loop) % loop;
          console.log(`[divoom] Screen ${lcd + 1}: warte ${wait} ms für Gleichlauf (Schleife ${loop} ms, Versatz ${offset} ms)`);
          await new Promise((r) => setTimeout(r, wait));
        }
        const startedAt = Date.now();
        await divoom.playGif(lcd, `http://${ip}:${MEDIA_PORT}/m/${name}`);
        // Erst weitermachen, wenn das Gerät die Datei ganz geladen hat und sie abspielt: Kommt der nächste
        // Befehl (z.B. die zweite Hälfte eines Zwei-Screen-Videos) zu früh, bleibt dieser Screen im Laden hängen.
        const ok = await downloaded;
        fetched.delete(name);
        if (!ok) throw new Error('Gerät hat die Animation nicht abgeholt (Firewall?)');
        await new Promise((r) => setTimeout(r, 2000));
        console.log(`[divoom] Screen ${lcd + 1}: Animation, ${frames.length} Bilder, ${Math.round(gif.length / 1024)} kB (${Date.now() - t} ms)`);
        return { ok: true, ms: Date.now() - t, bytes: gif.length, startedAt };
      } catch (e: any) {
        console.error(`[divoom] Screen ${lcd + 1}: ${e.message}`);
        return { ok: false, ms: Date.now() - t, error: String(e.message) };
      }
    });
    ipcMain.handle('pickFile', async (_e, name: string, extensions: string[]) => {
      const r = await dialog.showOpenDialog(win!, { properties: ['openFile'], filters: [{ name, extensions }] });
      return r.canceled ? null : r.filePaths[0];
    });
    ipcMain.handle('pickFolder', async () => {
      const r = await dialog.showOpenDialog(win!, { properties: ['openDirectory'] });
      return r.canceled ? null : r.filePaths[0];
    });
    ipcMain.handle('gitInfo', (_e, dir: string, fetchMinutes: number) => gitInfo(String(dir), Number(fetchMinutes) || 0));
    ipcMain.handle('readFile', (_e, file: string) => fs.promises.readFile(file));
    ipcMain.handle('readWidgetFile', (_e, rel: string) => {
      const file = path.resolve(WIDGET_DIR, rel);
      if (!file.startsWith(WIDGET_DIR + path.sep)) throw new Error('Datei liegt nicht im Widgets-Ordner');
      return fs.promises.readFile(file);
    });
    ipcMain.handle('discover', () => discover());
    ipcMain.handle('setBrightness', async (_e, v: number) => {
      try {
        await divoom.setBrightness(v);
        return { ok: true };
      } catch (e: any) {
        return { ok: false, error: String(e.message) };
      }
    });
    ipcMain.handle('fetchText', async (_e, url: string) => {
      const res = await fetch(url, { signal: AbortSignal.timeout(15000) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      // Zeichensatz aus dem Header, sonst aus der XML-Deklaration (viele RSS-Feeds sind ISO-8859-1)
      const bytes = Buffer.from(await res.arrayBuffer());
      const head = bytes.subarray(0, 200).toString('latin1');
      const charset = /charset=["']?([\w-]+)/i.exec(res.headers.get('content-type') ?? '')?.[1]
        ?? /^<\?xml[^>]*encoding=["']([\w-]+)/i.exec(head)?.[1]
        ?? 'utf-8';
      try {
        return new TextDecoder(charset).decode(bytes);
      } catch {
        return new TextDecoder('utf-8').decode(bytes);
      }
    });
    ipcMain.handle('sysInfo', () => sysInfo());
    ipcMain.handle('temps', () => readTemps());
    ipcMain.handle('openWidgets', () => shell.openPath(WIDGET_DIR));

    // Widgets beim Speichern neu laden
    let debounce: NodeJS.Timeout | undefined;
    let lastWidgets = JSON.stringify(readWidgets());
    fs.mkdirSync(WIDGET_DIR, { recursive: true });
    fs.watch(WIDGET_DIR, () => {
      clearTimeout(debounce);
      debounce = setTimeout(() => {
        // fs.watch meldet unter Windows auch ohne echte Änderung – nur bei geändertem Inhalt neu laden
        const list = readWidgets();
        const key = JSON.stringify(list);
        if (key === lastWidgets) return;
        lastWidgets = key;
        send('widgets', list);
      }, 150);
    });

    loadFonts();
    startMediaServer();
    claude.listen(config.claudePort);
    // Verknüpfung bei jedem Start neu schreiben: so stimmt sie auch, nachdem der Projektordner umgezogen ist
    if (process.argv.includes('--autostart-an') || autostartEnabled()) setAutostart(true);
    createWindow();
    createTray();
  });
}
