import { app, BrowserWindow, dialog, ipcMain, Menu, nativeImage, safeStorage, shell, Tray } from 'electron';
import { firmwareUpdate, updateStation } from './ota';
import { YoutubeStats, youtubeSource } from './youtube';
import { readStationBackup, stationSettingsFrom, writeSettings } from './stationSettings';
import http from 'node:http';
import { GifMedia } from './gifMedia';
import { ChildProcess, execFile, spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { AgentStatusTracker, listenForHooks } from './claudeStatus';
import { discover, Divoom, LCD_COUNT } from './divoom';
import { text, TextKey } from './i18n';
import { hookSettings } from './hooks';
import { defaultLight, LightConfig, LightController } from './light';
import { Station, StationConfig } from './station';
import { pcNetworks, pcPassword } from './wifi';
import { minutes, NightConfig, NightController, nightRules } from './night';

/** App files (interface, scripts, icon, bundled widgets): the project folder, or the installation folder. */
const ROOT = path.join(__dirname, '..', '..');
/**
 * Installed app: the files sit in resources/app next to the executable. (app.isPackaged doesn't fit, because it is
 * also true for the renamed development executable from npm run make-exe.)
 */
const INSTALLED = path.basename(ROOT) === 'app' && path.basename(path.dirname(ROOT)) === 'resources';
/**
 * Configuration, widgets and log: the project folder during development; for the installed app
 * %APPDATA%\MightY's Times Gate, because the installation folder is not meant to be edited.
 */
const DATA_DIR = INSTALLED ? app.getPath('userData') : ROOT;
const WIDGET_DIR = path.join(DATA_DIR, 'widgets');
const CONFIG_FILE = path.join(DATA_DIR, 'config.json');
const STATION_BACKUP = path.join(DATA_DIR, 'station-settings.json');

/**
 * Installed app: copy the bundled widgets into the data folder. A file is replaced by a newer bundled
 * version only if the user hasn't changed it (the hashes of the last copied versions are in .bundled.json).
 * Files an update no longer ships (e.g. renamed widgets) are removed, again only if unchanged.
 */
function syncBundledWidgets(): void {
  if (!INSTALLED) return;
  const source = path.join(ROOT, 'widgets');
  const registry = path.join(WIDGET_DIR, '.bundled.json');
  const hash = (file: string) => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
  let copied: Record<string, string> = {};
  try { copied = JSON.parse(fs.readFileSync(registry, 'utf8')); } catch { /* first start */ }
  const walk = (dir: string): string[] => fs.readdirSync(dir, { withFileTypes: true })
    .flatMap((e) => e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)]);
  const shipped = new Set<string>();
  for (const file of walk(source)) {
    const rel = path.relative(source, file);
    shipped.add(rel);
    const target = path.join(WIDGET_DIR, rel);
    const bundled = hash(file);
    const exists = fs.existsSync(target);
    if (exists && (copied[rel] === undefined || hash(target) !== copied[rel] || bundled === copied[rel])) continue;
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.copyFileSync(file, target);
    copied[rel] = bundled;
  }
  for (const rel of Object.keys(copied)) {
    if (shipped.has(rel)) continue;
    const target = path.join(WIDGET_DIR, rel);
    if (fs.existsSync(target) && hash(target) === copied[rel]) fs.rmSync(target);
    delete copied[rel];
  }
  fs.mkdirSync(WIDGET_DIR, { recursive: true });
  fs.writeFileSync(registry, JSON.stringify(copied, null, 2));
}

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
  autoRestart?: boolean;
  claudePort: number;
  /** Language of the widgets and agent status texts. */
  language: 'en' | 'de';
  screens: ScreenConfig[];
  /** Ambient light; missing until the app has read the setting from the device once. */
  light?: LightConfig;
  /** Optional ESP32 station that supplies the device while the PC is off. */
  station?: StationConfig;
  /** Night mode: screens off or dimmed and the ambient light off between two times of day. */
  night?: NightConfig;
}

function defaultConfig(): Config {
  return {
    deviceIp: '',
    devicePort: 9000,
    brightness: 80,
    live: true,
    claudePort: 47800,
    language: 'en',
    screens: Array.from({ length: LCD_COUNT }, () => ({ widget: null, options: {} })),
  };
}

// Configurations saved by older versions used German names. They are converted when loading,
// so updating keeps the user's settings; the new names are written with the next save.

/** Renamed widget ids (old → new). */
const RENAMED_WIDGETS: Record<string, string> = { uhr: 'clock', temperatur: 'temperature', '@bild': '@image', '@teil': '@part' };

/** Renamed options (old → new), per widget id (new id). */
const FILE_OPTIONS = { datei: 'file', breit: 'wide', versatz: 'offset', dauer: 'duration' };
const RENAMED_OPTIONS: Record<string, Record<string, string>> = {
  clock: { farbe: 'color', zeit: 'time', datum: 'dateFormat' },
  feed: { titel: 'title', minuten: 'refreshMinutes' },
  'git-status': { ordner: 'folder', fetchMinuten: 'fetchMinutes' },
  'claude-status': { schrift: 'textSize', groesse: 'textSize' },
  'claude-npc': { schlafNach: 'sleepAfter' },
  'claude-npc-pixel': { farbe: 'color', schlafNach: 'sleepAfter', jubelDauer: 'cheerFor' },
  temperature: { heiss: 'hot' },
  'system-temp': { heiss: 'hot' },
  text: { farbe: 'color', groesse: 'size' },
  '@image': FILE_OPTIONS,
  '@gif': FILE_OPTIONS,
  '@video': FILE_OPTIONS,
};

/** Renamed light settings and Claude moods (old → new). */
const RENAMED_LIGHT = {
  an: 'on', helligkeit: 'brightness', farbe: 'color', effekt: 'effect', farbwechsel: 'colorCycle',
  claude: 'followClaude', farben: 'colors', ruheNach: 'idleAfter',
};
const RENAMED_MOODS = { denkt: 'thinking', liest: 'reading', codet: 'coding', wartet: 'waiting', fertig: 'done' };

/** Moves values from old keys to new ones; a value already stored under the new key wins. */
function renameKeys(obj: Record<string, any> | undefined, renamed: Record<string, string>): void {
  if (!obj) return;
  for (const [from, to] of Object.entries(renamed)) {
    if (!(from in obj)) continue;
    if (!(to in obj)) obj[to] = obj[from];
    delete obj[from];
  }
}

function migrateScreen(screen: ScreenConfig & { replaced?: ScreenConfig; ersetzt?: ScreenConfig }): void {
  if (screen.widget && RENAMED_WIDGETS[screen.widget]) screen.widget = RENAMED_WIDGETS[screen.widget];
  renameKeys(screen.options, RENAMED_OPTIONS[screen.widget ?? ''] ?? {});
  renameKeys(screen, { ersetzt: 'replaced' });
  if (screen.replaced) migrateScreen(screen.replaced); // screen saved while a video spans it
}

function migrateConfig(cfg: Config): void {
  cfg.screens.forEach(migrateScreen);
  if (cfg.light) {
    renameKeys(cfg.light as any, RENAMED_LIGHT);
    renameKeys(cfg.light.colors, RENAMED_MOODS);
  }
}

function loadConfig(): Config {
  const cfg = defaultConfig();
  try {
    Object.assign(cfg, JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8')));
  } catch {
    /* first run */
  }
  while (cfg.screens.length < LCD_COUNT) cfg.screens.push({ widget: null, options: {} });
  cfg.station = stationSettingsFrom(cfg.station, INSTALLED ? readStationBackup(STATION_BACKUP) : undefined);
  migrateConfig(cfg);
  return cfg;
}

/** Log of starts and crashes (start.log), useful for troubleshooting autostart. */
const START_LOG = path.join(DATA_DIR, 'start.log');
function logStart(text: string): void {
  try {
    fs.appendFileSync(START_LOG, `${new Date().toISOString()} ${text}
`);
  } catch { /* not critical */ }
}
logStart(`Start ${process.argv.slice(1).join(' ')}`);
process.on('uncaughtException', (e) => { logStart(`Error: ${e.stack ?? e}`); console.error(e); });

let config = loadConfig();
let divoom = new Divoom(config.deviceIp, config.devicePort);
let win: BrowserWindow | null = null;
let tray: Tray | null = null;
let quitting = false;

function backupStation(): void {
  if (!INSTALLED || !config.station) return;
  try { writeSettings(STATION_BACKUP, config.station); }
  catch (e) { logStart('Station backup failed: ' + e); }
}

function saveConfig(next: Config): void {
  // The UI may not know the light yet (it only reads it after startup) – don't lose it in that case
  if (!next.light && config.light) next.light = config.light;
  const languageChanged = next.language !== config.language;
  if (next.live !== config.live || next.autoRestart !== config.autoRestart) divoom.resetTimeouts();
  next.station = stationSettingsFrom(next.station, config.station);
  const stationChanged = JSON.stringify(next.station) !== JSON.stringify(config.station);
  writeSettings(CONFIG_FILE, next);
  config = next;
  if (stationChanged) backupStation();
  if (languageChanged) {
    updateTrayMenu();
    light.relabel();
    station.relabel();
  }
  if (divoom.ip !== config.deviceIp || divoom.port !== config.devicePort) {
    divoom = new Divoom(config.deviceIp, config.devicePort);
  }
  night.update();
  light.update();
  station.update();
  station.pushSettings();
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

// CPU load from two measurements
let lastCpu = os.cpus().map((c) => c.times);
const lastFetch = new Map<string, number>();

function git(dir: string, args: string[], timeout = 8000): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile('git', args, { cwd: dir, timeout, windowsHide: true, env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } },
      (err, stdout) => (err ? reject(err) : resolve(String(stdout).trim())));
  });
}

/** State of a local repo: name, last commit, outgoing/incoming commits, changed files. */
async function gitInfo(dir: string, fetchMinutes: number) {
  const top = await git(dir, ['rev-parse', '--show-toplevel']);
  const remote = await git(top, ['remote', 'get-url', 'origin']).catch(() => '');
  const m = remote.match(/[:/]([^/:]+)\/([^/]+?)(?:\.git)?\/?$/);
  // incoming commits only show up after a fetch – throttled, in the background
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

/** Starts scripts/temps.ps1 on first use and always returns the most recently reported values. */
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
        } catch { /* incomplete line */ }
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

// Installed fonts (for the per-screen selection); until the list is available, a small default set applies.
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

// --- Animations: the app encodes a GIF and serves it on the LAN; the device fetches it. ---
const { GIFEncoder, quantize, applyPalette } = require('gifenc');
const MEDIA_PORT = 47801;
// The device doesn't play larger GIFs reliably; very large ones crash it.
const MAX_GIF_BYTES = 3.8 * 1024 * 1024;
const media = new GifMedia();

function lanIp(): string | undefined {
  const prefix = config.deviceIp.split('.').slice(0, 3).join('.');
  const all = Object.values(os.networkInterfaces()).flat().filter((n) => n && n.family === 'IPv4' && !n.internal);
  return (all.find((n) => n!.address.startsWith(prefix + '.')) ?? all[0])?.address;
}

function startMediaServer(): void {
  http
    .createServer(media.serve)
    .on('error', (e) => console.error('[media] server error:', e.message))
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

/** Text in the language chosen in the app. */
const tr = (key: TextKey, ...args: (string | number)[]) => text(config.language, key, ...args);

let youtubeGreenUntil = 0;
let lastSubscriberEvent = 0;
function currentLight(): LightConfig | undefined {
  const cfg = config.light;
  if (!cfg) return;
  if (night.active && config.night?.light) return { ...cfg, on: false };
  if (cfg.on && config.live && !night.active && Date.now() < youtubeGreenUntil) {
    return { ...cfg, color: '#32ed85', followClaude: false, colorCycle: false };
  }
  return cfg;
}

const light = new LightController(
  () => divoom,
  currentLight,
  (status) => send('light', status),
  tr,
);
const night = new NightController(
  () => divoom,
  () => config,
  (active, ended) => {
    light.update();
    send('night', { active, until: night.until });
    if (ended) send('resendAll', null);
  },
);

/** Time zone with its changes for the next 400 days: [[from UTC seconds, offset in minutes], …]. */
function timeZoneTable(): [number, number][] {
  const hour = 3600 * 1000;
  // full hours, so the table is the same on every call (it is compared to decide what to upload)
  let t = Math.floor(Date.now() / hour) * hour - 24 * hour;
  let last = -new Date(t).getTimezoneOffset();
  const table: [number, number][] = [[0, last]];
  for (const end = t + 400 * 24 * hour; t < end; t += hour) {
    const off = -new Date(t).getTimezoneOffset();
    if (off === last) continue;
    let m = t - hour;
    while (-new Date(m).getTimezoneOffset() !== off) m += 60000;
    table.push([Math.floor(m / 1000), off]);
    last = off;
  }
  return table;
}

/** What the station needs to know to act like the app while the PC is off. */
function stationSettings(): object {
  const n = config.night;
  return {
    bright: config.brightness,
    display: config.station?.display ?? 100,
    // rules: d = weekdays as bits (bit 0 = Sunday), f/t = minutes since midnight
    night: n
      ? {
        on: !!n.enabled, screens: n.screens, dim: Number(n.dim) || 0, light: !!n.light,
        rules: nightRules(n).map((r) => ({ d: r.days.reduce((b, d) => b | (1 << d), 0), f: minutes(r.from), t: minutes(r.to) })),
      }
      : { on: false },
    light: config.light,
    tz: timeZoneTable(),
  };
}

const station = new Station(
  () => ({ ...config, picId: divoom.picId }),
  () => send('stationTakeover', null),
  (key, arg) => send('station', key ? tr(key as TextKey, arg ?? '') : ''),
  stationSettings,
  (id) => { divoom.picId = Math.max(divoom.picId, id + 1); },
  (board, installed, storage) => {
    const update = firmwareUpdate(board, installed, firmwareVersion, storage);
    send('stationNotice', update && firmwareDir && fs.existsSync(path.join(firmwareDir, board + '-firmware.bin')) ? update : null);
  },
);
Divoom.beforeCommand = () => station.ready();
// Draw commands still waiting when the night begins must not switch the screens on again
Divoom.drawPaused = () => night.dark;

const claude = new AgentStatusTracker((s) => { send('claude', s); light.setAgent('Claude', s); }, () => config.language);
const codex = new AgentStatusTracker((s) => { send('codex', s); light.setAgent('Codex', s); }, () => config.language);

/** With --hidden (how autostart launches it) the window stays closed and the app sits only in the notification area. */
const START_HIDDEN = process.argv.includes('--hidden');
/**
 * Autostart via a shortcut in the Startup folder: the same electron.exe with the project folder, without a window.
 * (Windows did not reliably run the registry entry created by app.setLoginItemSettings.)
 */
const APP_NAME = "MightY's Times Gate";
const STARTUP_DIR = path.join(app.getPath('appData'), 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Startup');
const STARTUP_LINK = path.join(STARTUP_DIR, `${APP_NAME}.lnk`);

/** Copy of electron.exe with the app name as its description (npm run make-exe) – that's the name shown in Task Manager. */
const NAMED_EXE = path.join(path.dirname(process.execPath), `${APP_NAME}.exe`);

function autostartEnabled(): boolean {
  return fs.existsSync(STARTUP_LINK);
}
function setAutostart(on: boolean): void {
  if (on) {
    shell.writeShortcutLink(STARTUP_LINK, {
      target: INSTALLED || !fs.existsSync(NAMED_EXE) ? process.execPath : NAMED_EXE,
      args: INSTALLED ? '--hidden' : `"${ROOT}" --hidden`,
      cwd: INSTALLED ? path.dirname(process.execPath) : ROOT,
      description: APP_NAME,
    });
  } else {
    fs.rmSync(STARTUP_LINK, { force: true });
  }
  console.log(`[autostart] ${on ? 'enabled' : 'disabled'}`);
}

const ICON_FILE = path.join(ROOT, 'assets', 'icon.ico');

/** Answer to the window's request for a USB port (Web Serial), until the user picked one. */
let serialChoice: ((portId: string) => void) | undefined;

/** Firmware for the station installer: station/firmware in the repository, station-firmware next to the packaged app. */
const firmwareDir = [path.join(process.resourcesPath, 'station-firmware'), path.join(ROOT, 'station', 'firmware')]
  .find((d) => fs.existsSync(path.join(d, 'manifest.json')));
function bundledVersion(): string {
  if (!firmwareDir) return '';
  try { return JSON.parse(fs.readFileSync(path.join(firmwareDir, 'manifest.json'), 'utf8')).version ?? ''; }
  catch { return ''; }
}
const firmwareVersion = bundledVersion();

function stationFirmware(): { manifest: any; files: Record<string, Uint8Array> } | null {
  const dir = firmwareDir;
  if (!dir) return null;
  try {
    const manifest = JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8'));
    const files: Record<string, Uint8Array> = {};
    for (const f of fs.readdirSync(dir)) if (f.endsWith('.bin')) files[f] = fs.readFileSync(path.join(dir, f));
    return { manifest, files };
  } catch {
    return null;
  }
}

function createWindow(): void {
  win = new BrowserWindow({
    show: !START_HIDDEN,
    width: 1240,
    height: 850,
    minWidth: 1120,
    minHeight: 850, // the video settings are the tallest column
    title: APP_NAME,
    icon: ICON_FILE,
    backgroundColor: '#15161a',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, '..', 'preload.js'),
      backgroundThrottling: false, // widgets keep running while the window is hidden
    },
  });
  win.loadFile(path.join(ROOT, 'src', 'renderer', 'index.html'));
  // Station installer: the window writes the firmware over USB (Web Serial); the user picks the port in the window
  win.webContents.session.on('select-serial-port', (event, ports, _wc, callback) => {
    event.preventDefault();
    serialChoice = callback;
    send('serialPorts', ports.map((p) => ({ id: p.portId, name: p.displayName || p.portName, port: p.portName, vendor: p.vendorId ?? '' })));
  });
  win.webContents.on('console-message', (e) => {
    if (e.level === 'warning' || e.level === 'error') console.error(`[window] ${e.message}`);
  });
  // Minimizing sends the window to the notification area instead of the taskbar
  win.on('minimize', () => win?.hide());
  win.on('close', (e) => {
    if (!quitting) {
      e.preventDefault();
      win?.hide(); // keeps running in the tray
    }
  });
}

function createTray(): void {
  const size = 16;
  const buf = Buffer.alloc(size * size * 4);
  for (let i = 0; i < size * size; i++) {
    const x = i % size;
    const y = (i / size) | 0;
    const on = x % 3 !== 2 && y > 2 && y < 13; // five small "screens"
    buf.set(on ? [0x30, 0x90, 0xff, 0xff] : [0, 0, 0, 0], i * 4); // BGRA
  }
  const icon = nativeImage.createFromPath(ICON_FILE);
  tray = new Tray(icon.isEmpty() ? nativeImage.createFromBitmap(buf, { width: size, height: size }) : icon);
  tray.setToolTip(APP_NAME);
  updateTrayMenu();
  tray.on('click', () => win?.show());
}

/** Tray menu in the current language (rebuilt when the language changes). */
function updateTrayMenu(): void {
  tray?.setContextMenu(
    Menu.buildFromTemplate([
      { label: tr('trayOpen'), click: () => win?.show() },
      {
        label: tr('trayAutostart'),
        type: 'checkbox',
        checked: autostartEnabled(),
        click: (item) => setAutostart(item.checked),
      },
      ...(['claude', 'codex'] as const).map((agent): Electron.MenuItemConstructorOptions => {
        const hooks = hookSettings(agent, config.claudePort);
        return {
          label: tr(agent === 'claude' ? 'trayHooks' : 'trayCodexHooks'),
          type: 'checkbox',
          checked: hooks.installed(),
          click: (item) => {
            try {
              hooks.set(item.checked);
              if (agent === 'codex' && item.checked) {
                void dialog.showMessageBox({ message: tr('codexReview') });
              }
            } catch (e: any) {
              dialog.showErrorBox(APP_NAME, e.message ?? String(e));
            }
            updateTrayMenu();
          },
        };
      }),
      { label: tr('trayQuit'), click: () => { quitting = true; app.quit(); } },
    ]),
  );
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => win?.show());
  app.on('child-process-gone', (_event, details) => {
    if (details.type !== 'GPU' || details.reason === 'clean-exit' || quitting) return;
    logStart('GPU process lost: ' + details.reason);
    send('graphicsReset', null);
  });
  let handedOver = false;
  app.on('before-quit', (e) => {
    quitting = true;
    tempsProc?.kill();
    // Hand the screens over to the station before quitting (upload what changed, then /bye)
    if (!handedOver) {
      handedOver = true;
      e.preventDefault();
      station.finish().catch(() => undefined).finally(() => app.quit());
    }
  });

  app.whenReady().then(() => {
    backupStation();
    ipcMain.handle('getState', () => ({ config, widgets: readWidgets(), claude: claude.status, codex: codex.status, fonts }));
    ipcMain.handle('stationStatus', (_event, refresh: boolean) => {
      if (refresh) station.refreshFirmware();
      station.relabel();
    });
    ipcMain.handle('nightStatus', () => ({ active: night.active, until: night.until }));
    ipcMain.handle('stationFirmware', () => stationFirmware());
    const keyFile = (id: string) => path.join(app.getPath('userData'), 'station-' + id + '.key');
    const profile = app.getPath('userData');
    const youtubeFile = path.join(profile, 'youtube.key');
    const historyFile = path.join(profile, 'youtube-history.json');
    let youtubeKey = '';
    let history = {};
    try { youtubeKey = safeStorage.decryptString(fs.readFileSync(youtubeFile)); } catch { /* not configured */ }
    try { history = JSON.parse(fs.readFileSync(historyFile, 'utf8')) ?? {}; } catch { /* first measurement */ }
    const youtube = new YoutubeStats(() => youtubeKey, history, data => writeSettings(historyFile, data));
    const sources = new Map<string, string>();
    ipcMain.handle('youtubeConfigured', () => !!youtubeKey);
    ipcMain.handle('youtubeHelp', () => shell.openExternal('https://console.cloud.google.com/apis/library/youtube.googleapis.com'));
    ipcMain.handle('youtubeKey', (_event, input: string) => {
      const key = input.trim();
      if (key) {
        if (!/^[a-zA-Z0-9_-]{20,128}$/.test(key) || !safeStorage.isEncryptionAvailable()) return false;
        fs.writeFileSync(youtubeFile, safeStorage.encryptString(key));
      } else if (fs.existsSync(youtubeFile)) fs.unlinkSync(youtubeFile);
      youtubeKey = key;
      youtube.clear();
      sources.clear();
      return true;
    });
    ipcMain.handle('youtubeStats', async (_event, channel: string, seconds: number, forStation: boolean) => {
      const stats = await youtube.read(channel, seconds);
      if (!forStation && stats.gain && stats.at && stats.at > lastSubscriberEvent && Date.now() - stats.at < 10000 &&
          config.live && config.light?.on && !night.active && config.screens.some(s =>
            s.widget === 'youtube' && s.options.green === true && String(s.options.channel).trim() === channel.trim())) {
        lastSubscriberEvent = stats.at;
        youtubeGreenUntil = Date.now() + 5000;
        light.update();
        setTimeout(() => light.update(), 5100);
      }
      const device = station.youtubeDevice;
      if (!forStation || !device || !youtubeKey || !stats.id) return stats;
      const name = device + ':' + stats.id;
      try {
        if (!sources.has(name)) {
          const pairing = safeStorage.decryptString(fs.readFileSync(keyFile(device)));
          sources.set(name, youtubeSource(stats.id, youtubeKey, pairing));
        }
        return { ...stats, source: sources.get(name) };
      } catch { return stats; } // unpaired: the station keeps a snapshot
    });
    ipcMain.handle('stationPair', (_event, id: string, key: string) => {
      if (!/^[a-f0-9]{12}$/.test(id) || !/^[a-f0-9]{64}$/.test(key) || !safeStorage.isEncryptionAvailable()) return false;
      fs.writeFileSync(keyFile(id), safeStorage.encryptString(key));
      sources.clear();
      return true;
    });
    ipcMain.handle('stationUpdate', () => station.withFirmwareUpload(async base => {
      const fw = stationFirmware();
      if (!fw) return 'failed';
      return updateStation(base, fw, id => {
        try { return safeStorage.decryptString(fs.readFileSync(keyFile(id))); }
        catch { return undefined; }
      }, async (board, from, to) => {
        if (!win || win.isDestroyed()) return false;
        const answer = await dialog.showMessageBox(win, {
          type: 'question', title: APP_NAME, message: tr('otaConfirm', board === 'tdisplay' ? 'LilyGO T-Display' : 'ESP32', from, to),
          detail: base, buttons: [tr('otaCancel'), tr('otaStart')], cancelId: 0, defaultId: 0,
        });
        return answer.response === 1;
      }, (phase, version) => send('otaProgress', { phase, version }));
    }));
    ipcMain.handle('pcNetworks', () => pcNetworks());
    // The password goes straight to the installer, which hands it to the station over USB; it is not stored
    ipcMain.handle('pcPassword', (_e, ssid: string) => pcPassword(String(ssid)));
    ipcMain.handle('serialChoose', (_e, portId: string) => {
      serialChoice?.(portId);
      serialChoice = undefined;
    });
    ipcMain.handle('stationTemplate', (_e, lcd: number, bytes: Uint8Array | null) => station.setTemplate(lcd, bytes ? Buffer.from(bytes) : null));
    ipcMain.handle('saveConfig', (_e, next: Config) => saveConfig(next));
    // Light setting for the UI; taken from the device the first time
    ipcMain.handle('lightInit', async () => {
      if (!config.light) {
        if (!config.deviceIp) return { light: null, status: tr('light', tr('lightNoDevice')) };
        const l = defaultLight();
        try {
          const d = await light.read();
          l.on = d.OnOff !== 0;
          l.brightness = Number(d.Brightness ?? l.brightness);
          l.color = String(d.Color ?? l.color).toLowerCase();
          l.colorCycle = d.ColorCycle === 1;
          l.effect = Number(d.LightList?.[d.SelectLightIndex ?? 0]?.SelectEffect ?? 0);
        } catch (e: any) {
          return { light: null, status: tr('light', e.message ?? e) };
        }
        saveConfig({ ...config, light: l });
      }
      return { light: config.light, status: light.status };
    });
    ipcMain.handle('sendFrame', async (_e, lcd: number, jpeg: string) => {
      const t = Date.now();
      try {
        // Screens off at night: only keep the image for the station, everything is sent again in the morning
        if (night.dark) {
          station.remember(lcd, 'jpg', Buffer.from(jpeg, 'base64'));
          return { ok: true, ms: 0 };
        }
        await divoom.sendFrame(lcd, jpeg);
        station.remember(lcd, 'jpg', Buffer.from(jpeg, 'base64'));
        console.log(`[divoom] screen ${lcd + 1} sent (${Date.now() - t} ms)`);
        return { ok: true, ms: Date.now() - t };
      } catch (e: any) {
        console.error(`[divoom] Screen ${lcd + 1}: ${e.message}`);
        return { ok: false, ms: Date.now() - t, error: String(e.message) };
      }
    });
    ipcMain.handle('playAnimation', async (_e, lcd: number, frames: Uint8Array[], delays: number[], syncWith?: number, offset = 0) => {
      const t = Date.now();
      try {
        if (night.dark) return { ok: true, ms: 0, startedAt: Date.now() };
        const ip = lanIp();
        if (!ip) throw new Error(tr('noLanIp'));
        const gif = encodeGif(frames, delays, 128);
        if (gif.length > MAX_GIF_BYTES) {
          throw new Error(tr('gifTooLarge', (gif.length / 1048576).toFixed(1)));
        }
        if (syncWith) {
          // Second half of a two-screen video: start exactly a multiple of the loop length after the first,
          // then both screens run in sync.
          const loop = delays.reduce((a, b) => a + b, 0);
          // offset: manually set offset (positive = this half starts later)
          const wait = ((((loop - ((Date.now() - syncWith) % loop)) + offset) % loop) + loop) % loop;
          console.log(`[divoom] screen ${lcd + 1}: waiting ${wait} ms to sync (loop ${loop} ms, offset ${offset} ms)`);
          await new Promise((r) => setTimeout(r, wait));
        }
        const gate = divoom;
        const played = await gate.playGif(lcd, () =>
          media.open(lcd, gate.ip, `http://${ip}:${MEDIA_PORT}`, gif, tr('notFetched')));
        if (played.skipped) return { ok: true, ms: 0, startedAt: Date.now() };
        const { startedAt } = played;
        // The second half of a two-screen video only makes sense together with the first; the station shows single screens
        if (!syncWith) station.remember(lcd, 'gif', gif);
        console.log(`[divoom] screen ${lcd + 1}: animation, ${frames.length} frames, ${Math.round(gif.length / 1024)} kB (${Date.now() - t} ms)`);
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
      if (!file.startsWith(WIDGET_DIR + path.sep)) throw new Error(tr('notInWidgets'));
      return fs.promises.readFile(file);
    });
    ipcMain.handle('discover', () => discover());
    let rebooting = false;
    const canRestart = (gate: Divoom) => gate === divoom && !!gate.ip && !quitting &&
      !!win && !win.isDestroyed() && config.live && config.autoRestart !== false && !night.active;
    Divoom.autoRestartEnabled = gate => !rebooting && canRestart(gate);
    async function restartGate(gate: Divoom, automatic: boolean) {
      if (rebooting || !win || win.isDestroyed() || !gate.ip || gate !== divoom) return 'cancel';
      rebooting = true;
      try {
        if (!automatic) {
          const answer = await dialog.showMessageBox(win, {
            type: 'question', title: APP_NAME, message: tr('rebootConfirm', gate.ip),
            detail: tr('rebootDetail'), buttons: [tr('otaCancel'), tr('rebootStart')], cancelId: 0, defaultId: 0,
          });
          if (answer.response !== 1 || gate !== divoom) return 'cancel';
        }
        send('rebootStage', automatic ? 'automatic' : 'queued');
        const result = await gate.reboot(step => send('rebootStage', step),
          () => gate === divoom && !quitting && (!automatic || canRestart(gate)));
        if (gate !== divoom || result === 'cancel') return 'cancel';
        if (result !== 'offline') {
          night.reapply();
          light.reapply();
        }
        return result;
      } finally {
        rebooting = false;
      }
    }
    ipcMain.handle('rebootGate', () => restartGate(divoom, false));
    Divoom.onTimeoutBurst = gate => {
      logStart('Times Gate: three timeouts, requesting automatic restart');
      void restartGate(gate, true).then(
        result => { logStart('Automatic restart: ' + result); send('autoRestartDone', { result }); },
        error => { logStart('Automatic restart failed: ' + error); send('autoRestartDone', { error: String(error) }); },
      );
    };
    ipcMain.handle('setBrightness', async (_e, v: number) => {
      // At night the night mode decides; the new value applies in the morning
      if (night.active) return { ok: true };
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
      // Charset from the header, otherwise from the XML declaration (many RSS feeds are ISO-8859-1)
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
    // Reachability of a website (website widget): status code and response time
    ipcMain.handle('httpStatus', async (_e, url: string) => {
      const t = Date.now();
      try {
        const res = await fetch(url, { redirect: 'follow', signal: AbortSignal.timeout(10000), headers: { 'User-Agent': 'MightYs-TimesGate' } });
        res.body?.cancel().catch(() => undefined);
        return { ok: res.status >= 200 && res.status < 400, status: res.status, ms: Date.now() - t, error: '' };
      } catch (e: any) {
        return { ok: false, status: 0, ms: Date.now() - t, error: String(e.cause?.code ?? e.message ?? e) };
      }
    });
    ipcMain.handle('sysInfo', () => sysInfo());
    ipcMain.handle('temps', () => readTemps());
    ipcMain.handle('openWidgets', () => shell.openPath(WIDGET_DIR));

    // Reload widgets on save
    let debounce: NodeJS.Timeout | undefined;
    let lastWidgets = JSON.stringify(readWidgets());
    try {
      syncBundledWidgets();
    } catch (e: any) {
      logStart(`Copying widgets failed: ${e.stack ?? e}`);
    }
    fs.mkdirSync(WIDGET_DIR, { recursive: true });
    fs.watch(WIDGET_DIR, () => {
      clearTimeout(debounce);
      debounce = setTimeout(() => {
        // On Windows fs.watch fires even without a real change – only reload when the content changed
        const list = readWidgets();
        const key = JSON.stringify(list);
        if (key === lastWidgets) return;
        lastWidgets = key;
        send('widgets', list);
      }, 150);
    });

    loadFonts();
    startMediaServer();
    listenForHooks(config.claudePort, claude, codex);
    station.start();
    night.update();
    // Rewrite the shortcut on every start so it stays correct even after the project folder has moved
    if (process.argv.includes('--autostart-on') || autostartEnabled()) setAutostart(true);
    createWindow();
    createTray();
  });
}
