// Oberfläche + Widget-Laufzeit. Jedes Widget zeichnet auf ein 128x128-Canvas;
// geänderte Bilder gehen über den Hauptprozess an das Gerät.

type OptionValue = string | number | boolean;

interface WidgetModule {
  name?: string;
  /** Millisekunden zwischen zwei draw()-Aufrufen (Standard 1000). */
  interval?: number | ((ctx: WidgetContext) => number);
  /** Mindestabstand in ms zwischen zwei Bildern an das Gerät (Standard 3000). Gesendet wird ohnehin nur bei geändertem Bild. */
  sendGap?: number;
  /** Einstellbare Werte mit ihren Standardwerten. */
  options?: Record<string, OptionValue>;
  /** Optionen, die per Dialog gewählt werden statt getippt: { ordner: 'folder' }. */
  pick?: Record<string, 'folder'>;
  /** Optionen mit fester Auswahl (Dropdown): { theme: ['Simple', 'Cyberpunk'] }. */
  choices?: Record<string, string[]>;
  /** Standbild-Widget: wird alle `interval` ms gezeichnet, gesendet wird nur bei geändertem Bild. */
  draw?(g: CanvasRenderingContext2D, ctx: WidgetContext): void | Promise<void>;
  /**
   * Animiertes Widget (statt draw): state() nennt den aktuellen Zustand, drawFrame() zeichnet Bild k von n
   * der Endlosschleife für diesen Zustand. Bei jedem Zustandswechsel geht die passende Schleife ans Gerät.
   */
  state?(ctx: WidgetContext): string;
  drawFrame?(g: CanvasRenderingContext2D, ctx: WidgetContext, state: string, k: number, n: number): void;
  /** Bilder pro Schleife (Standard 16) und Dauer eines Bildes in ms (Standard 100, in 10-ms-Schritten). */
  frames?: number;
  delay?: number;
  /**
   * Animiertes Widget aus fertigen GIF-Dateien (statt drawFrame): Zustand → Datei, relativ zum Widgets-Ordner.
   * Jedes Bild wird mittig auf 128x128 zugeschnitten, Bildzahl und Tempo kommen aus der Datei.
   */
  gifs?: Record<string, string>;
}

interface WidgetContext {
  now: Date;
  size: number;
  screen: number;
  /** Bleibt zwischen draw()-Aufrufen erhalten. */
  state: Record<string, any>;
  options: Record<string, OptionValue>;
  /** Für diesen Screen gewählte Schriftart, z.B. g.font = `bold 20px "${ctx.font}"`. */
  font: string;
  claude: any;
  sys: { cpu: number; memUsed: number; memTotal: number };
  fetchText(url: string): Promise<string>;
  fetchJson(url: string): Promise<any>;
  /** CPU- und GPU-Temperatur in °C: { cpu, cpuSource: 'lhm' | 'acpi', gpu, gpuName, gpuLoad, gpuFan, gpuPower }. */
  temps(): Promise<any>;
  /** Stand eines lokalen Git-Repos; fetchMinutes > 0 holt höchstens so oft die Gegenseite ab. */
  git(dir: string, fetchMinutes?: number): Promise<any>;
  /** Bricht Text auf maxWidth Pixel um (mit der aktuell gesetzten Schrift). */
  wrap(text: string, maxWidth: number): string[];
}

interface ScreenConfig {
  widget: string | null;
  font?: string;
  options: Record<string, OptionValue>;
  /** Was der rechte Nachbar zeigte, bevor ein Zwei-Screen-Video ihn belegt hat. */
  ersetzt?: ScreenConfig;
}
interface Config {
  deviceIp: string; devicePort: number; brightness: number; live: boolean; claudePort: number;
  screens: ScreenConfig[];
  light?: LightConfig;
}
interface LightConfig {
  an: boolean; helligkeit: number; farbe: string; effekt: number; farbwechsel: boolean;
  claude: boolean; farben: Record<string, string>; ruheNach: number;
}

interface Slot {
  index: number;
  canvas: HTMLCanvasElement;
  g: CanvasRenderingContext2D;
  select: HTMLSelectElement;
  optsEl: HTMLElement;
  statusEl: HTMLElement;
  mod: WidgetModule | null;
  state: Record<string, any>;
  gen: number;
  timer: number;
  sentHash: number;
  pending: { jpeg: string; hash: number } | null;
  sending: boolean;
  /** Ausschnitt verschieben/zoomen (nur beim Video-Widget gesetzt). */
  crop?: (dx: number, dy: number, zoom: number) => void;
  /** Beide Hälften eines Zwei-Screen-Videos ohne Neurendern erneut senden (nach geändertem Versatz). */
  resendRight?: () => void;
  lastSendAt: number;
  gapTimer: number;
}

const api = (window as any).tg;
const SIZE = 128;
const DEFAULT_SEND_GAP_MS = 3000;
const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

let config: Config;
let claude: any = { state: 'idle', activity: '', step: '', project: '', tool: '', updatedAt: 0, sessions: 0 };
let sys = { cpu: 0, memUsed: 0, memTotal: 1 };
/** Eingebautes Widget: spielt eine GIF-Datei ab (kein draw(), das Gerät spielt die Animation selbst). */
const GIF_ID = '@gif';
// Am Gerät getestet: 600 Bilder / 3,8 MB laufen sauber durch, 1200 Bilder / 7,6 MB springen vorzeitig zurück.
const MAX_FRAMES = 600;
/** Eingebautes Widget: Ausschnitt eines Videos als Schleife, wahlweise über diesen und den nächsten Screen. */
const VIDEO_ID = '@video';
/** Markiert den Screen, der die rechte Hälfte eines Zwei-Screen-Videos zeigt. */
const PART_ID = '@teil';
/** Eingebautes Widget: ein Standbild aus einer Bilddatei, Ausschnitt wählbar. */
const IMAGE_ID = '@bild';
const DEFAULT_FONT = 'Segoe UI';
let fonts: string[] = [DEFAULT_FONT];
const modules = new Map<string, WidgetModule>();
const moduleErrors = new Map<string, string>();
const slots: Slot[] = [];

async function loadModules(list: { id: string; source: string }[]): Promise<void> {
  modules.clear();
  moduleErrors.clear();
  for (const w of list) {
    const url = URL.createObjectURL(new Blob([w.source], { type: 'text/javascript' }));
    try {
      const m = await import(url);
      if (typeof m.default?.draw !== 'function' && typeof m.default?.drawFrame !== 'function' && !m.default?.gifs) {
        throw new Error('export default { draw(g, ctx) {…} }, drawFrame(g, ctx, state, k, n) oder gifs fehlt');
      }
      modules.set(w.id, m.default);
    } catch (e: any) {
      moduleErrors.set(w.id, String(e.message ?? e));
    } finally {
      URL.revokeObjectURL(url);
    }
  }
}

function persist(): void {
  api.saveConfig(config);
}

function setStatus(slot: Slot, text: string, err = false): void {
  slot.statusEl.textContent = text;
  slot.statusEl.classList.toggle('err', err);
}

function fillSelect(slot: Slot): void {
  const current = config.screens[slot.index].widget;
  slot.select.innerHTML = '';
  slot.select.add(new Option('— nichts senden —', ''));
  slot.select.add(new Option('Bild-Datei', IMAGE_ID));
  slot.select.add(new Option('GIF-Datei', GIF_ID));
  slot.select.add(new Option('Video-Datei', VIDEO_ID));
  if (current === PART_ID) slot.select.add(new Option('(rechte Hälfte des Videos)', PART_ID));
  for (const [id, mod] of modules) slot.select.add(new Option(mod.name ?? id, id));
  for (const id of moduleErrors.keys()) slot.select.add(new Option(`${id} (Fehler)`, id));
  slot.select.value = current ?? '';
}

/** Dateiname, der bei Platzmangel mit … gekürzt wird (voller Pfad im Tooltip). */
function fileName(file: unknown): HTMLElement {
  const span = document.createElement('span');
  span.className = 'name';
  span.textContent = file ? String(file).split(/[\\/]/).pop()! : 'keine Datei';
  span.title = file ? String(file) : '';
  return span;
}

/** Zeile "Dateiname, darunter der Auswahlknopf". */
function fileRow(slot: Slot, file: unknown, button: HTMLElement): void {
  const box = document.createElement('div');
  box.className = 'file';
  box.append(fileName(file), button);
  slot.optsEl.append(box);
}

function buildOptions(slot: Slot): void {
  slot.optsEl.innerHTML = '';
  if (config.screens[slot.index].widget === IMAGE_ID) {
    const o = config.screens[slot.index].options;
    const button = document.createElement('button');
    button.textContent = 'Bild wählen …';
    button.addEventListener('click', async () => {
      const picked = await api.pickFile('Bild', ['png', 'jpg', 'jpeg', 'webp', 'bmp', 'gif']);
      if (!picked) return;
      config.screens[slot.index].options = { datei: picked };
      persist();
      startSlot(slot);
    });
    fileRow(slot, o.datei, button);
    const hint = document.createElement('div');
    hint.className = 'hint';
    hint.textContent = 'Ausschnitt: in der Vorschau ziehen, Mausrad zoomt';
    slot.optsEl.append(hint);
    return;
  }
  if (config.screens[slot.index].widget === VIDEO_ID) {
    buildVideoOptions(slot);
    return;
  }
  if (config.screens[slot.index].widget === GIF_ID) {
    const file = String(config.screens[slot.index].options.datei ?? '');
    const button = document.createElement('button');
    button.textContent = 'GIF wählen …';
    button.addEventListener('click', async () => {
      const picked = await api.pickFile('GIF', ['gif']);
      if (!picked) return;
      config.screens[slot.index].options.datei = picked;
      persist();
      startSlot(slot);
    });
    fileRow(slot, file, button);
    return;
  }
  if (slot.mod) {
    const label = document.createElement('label');
    label.append('Schriftart');
    const select = document.createElement('select');
    const current = config.screens[slot.index].font ?? DEFAULT_FONT;
    for (const f of fonts.includes(current) ? fonts : [current, ...fonts]) {
      const opt = new Option(f, f);
      opt.style.fontFamily = `"${f}"`; // jeder Eintrag in seiner eigenen Schrift
      opt.style.fontSize = '15px';
      select.add(opt);
    }
    select.value = current;
    select.style.fontFamily = `"${current}"`;
    select.addEventListener('change', () => {
      config.screens[slot.index].font = select.value;
      select.style.fontFamily = `"${select.value}"`;
      persist();
    });
    label.append(select);
    slot.optsEl.append(label);
  }
  const defaults = slot.mod?.options ?? {};
  const values = config.screens[slot.index].options;
  for (const [key, def] of Object.entries(defaults)) {
    if (slot.mod?.pick?.[key] === 'folder') {
      const button = document.createElement('button');
      button.textContent = 'Ordner wählen …';
      button.addEventListener('click', async () => {
        const picked = await api.pickFolder();
        if (!picked) return;
        values[key] = picked;
        persist();
        buildOptions(slot);
        startSlot(slot);
      });
      fileRow(slot, values[key] ?? '', button);
      continue;
    }
    const list = slot.mod?.choices?.[key];
    if (list) {
      const label = document.createElement('label');
      label.append(key);
      const select = document.createElement('select');
      for (const c of list) select.add(new Option(c, c));
      select.value = String(values[key] ?? def);
      select.addEventListener('change', () => {
        values[key] = select.value;
        persist();
      });
      label.append(select);
      slot.optsEl.append(label);
      continue;
    }
    const label = document.createElement('label');
    label.append(key);
    const input = document.createElement('input');
    const value = values[key] ?? def;
    if (typeof def === 'boolean') {
      input.type = 'checkbox';
      input.checked = Boolean(value);
    } else {
      input.type = typeof def === 'number' ? 'number' : /^#[0-9a-f]{6}$/i.test(def) ? 'color' : 'text';
      input.value = String(value);
    }
    input.addEventListener('change', () => {
      values[key] = typeof def === 'boolean' ? input.checked : typeof def === 'number' ? Number(input.value) : input.value;
      persist();
    });
    label.append(input);
    slot.optsEl.append(label);
  }
}

function wrapText(g: CanvasRenderingContext2D, text: string, maxWidth: number): string[] {
  const lines: string[] = [];
  let line = '';
  for (const word of String(text).split(/\s+/)) {
    let w = word;
    // überlange Wörter (Pfade usw.) hart trennen
    while (g.measureText(w).width > maxWidth && w.length > 1) {
      let n = w.length - 1;
      while (n > 1 && g.measureText(w.slice(0, n)).width > maxWidth) n--;
      if (line) { lines.push(line); line = ''; }
      lines.push(w.slice(0, n));
      w = w.slice(n);
    }
    const test = line ? `${line} ${w}` : w;
    if (g.measureText(test).width > maxWidth && line) {
      lines.push(line);
      line = w;
    } else {
      line = test;
    }
  }
  if (line) lines.push(line);
  return lines;
}

function makeContext(slot: Slot, g: CanvasRenderingContext2D = slot.g): WidgetContext {
  return {
    now: new Date(),
    size: SIZE,
    screen: slot.index,
    state: slot.state,
    options: { ...(slot.mod?.options ?? {}), ...config.screens[slot.index].options },
    font: config.screens[slot.index].font ?? DEFAULT_FONT,
    claude,
    sys,
    fetchText: (url) => api.fetchText(url),
    fetchJson: async (url) => JSON.parse(await api.fetchText(url)),
    git: (dir, fetchMinutes = 0) => api.gitInfo(dir, fetchMinutes),
    temps: () => api.temps(),
    wrap: (text, maxWidth) => wrapText(g, text, maxWidth),
  };
}

function hashBytes(bytes: Uint8ClampedArray): number {
  let h = 2166136261;
  for (let i = 0; i < bytes.length; i++) h = Math.imul(h ^ bytes[i], 16777619);
  return h >>> 0;
}

function queueFrame(slot: Slot): void {
  const hash = hashBytes(slot.g.getImageData(0, 0, SIZE, SIZE).data);
  if (hash === slot.sentHash) {
    slot.pending = null; // wieder beim gesendeten Stand – wartendes Zwischenbild verwerfen
    return;
  }
  // Die Times Gate erwartet JPEG (Base64), keine rohen RGB-Daten wie der Pixoo-64.
  const jpeg = slot.canvas.toDataURL("image/jpeg", 0.95).split(",")[1];
  slot.pending = { jpeg, hash };
  pump(slot);
}

/** Schickt immer nur das neueste Bild; während eines Uploads auflaufende Bilder werden übersprungen. */
async function pump(slot: Slot): Promise<void> {
  if (slot.sending || !slot.pending) return;
  if (!config.live || !config.deviceIp) {
    setStatus(slot, config.deviceIp ? 'Vorschau (Live senden ist aus)' : 'Vorschau (kein Gerät)');
    return;
  }
  // Mindestabstand des Widgets einhalten: liegt das letzte Senden lange genug zurück, geht das Bild
  // sofort raus, sonst erst nach Ablauf – dann aber gleich der neueste Stand.
  const wait = slot.lastSendAt + (slot.mod?.sendGap ?? DEFAULT_SEND_GAP_MS) - Date.now();
  if (wait > 0) {
    clearTimeout(slot.gapTimer);
    slot.gapTimer = window.setTimeout(() => pump(slot), wait);
    return;
  }
  const frame = slot.pending;
  slot.pending = null;
  slot.sending = true;
  slot.lastSendAt = Date.now();
  const res = await api.sendFrame(slot.index, frame.jpeg);
  slot.sending = false;
  if (res.ok) {
    slot.sentHash = frame.hash;
    setStatus(slot, `gesendet ${new Date().toLocaleTimeString()} (${res.ms} ms)`);
  } else {
    setStatus(slot, `Senden fehlgeschlagen: ${res.error}`, true);
  }
  if (slot.pending) pump(slot);
}

async function tick(slot: Slot, gen: number): Promise<void> {
  if (slot.gen !== gen || !slot.mod) return;
  // In einen Puffer zeichnen und erst das fertige Bild zeigen – sonst flackert die Vorschau,
  // solange ein Widget in draw() auf Daten wartet.
  const buffer = document.createElement('canvas');
  buffer.width = buffer.height = SIZE;
  const g = buffer.getContext('2d')!;
  try {
    g.save();
    g.fillStyle = '#000';
    g.fillRect(0, 0, SIZE, SIZE);
    await slot.mod.draw!(g, makeContext(slot, g));
    g.restore();
    if (slot.gen !== gen) return;
    slot.g.drawImage(buffer, 0, 0);
    queueFrame(slot);
  } catch (e: any) {
    g.restore();
    setStatus(slot, `Widget-Fehler: ${e.message ?? e}`, true);
  }
  if (slot.gen === gen) {
    const iv = slot.mod.interval;
    const wait = typeof iv === 'function' ? Number(iv(makeContext(slot))) || 1000 : iv ?? 1000;
    slot.timer = window.setTimeout(() => tick(slot, gen), Math.max(100, wait));
  }
}

/** GIF aus dem Widgets-Ordner lesen und jedes Bild mittig auf 128x128 zuschneiden. */
async function readGifLoop(rel: string): Promise<{ frames: ImageData[]; delays: number[] }> {
  const bytes: Uint8Array = await api.readWidgetFile(rel);
  const decoder = new (window as any).ImageDecoder({ data: bytes, type: 'image/gif' });
  await decoder.tracks.ready;
  const count = Math.min(decoder.tracks.selectedTrack.frameCount, MAX_FRAMES);
  const canvas = new OffscreenCanvas(SIZE, SIZE);
  const g = canvas.getContext('2d', { willReadFrequently: true })!;
  g.imageSmoothingQuality = 'high';
  const frames: ImageData[] = [];
  const delays: number[] = [];
  for (let i = 0; i < count; i++) {
    const { image } = await decoder.decode({ frameIndex: i });
    const scale = Math.max(SIZE / image.displayWidth, SIZE / image.displayHeight);
    const w = image.displayWidth * scale;
    const h = image.displayHeight * scale;
    g.fillStyle = '#000';
    g.fillRect(0, 0, SIZE, SIZE);
    g.drawImage(image, (SIZE - w) / 2, (SIZE - h) / 2, w, h);
    delays.push(Math.min(1000, Math.max(20, Math.round((image.duration ?? 100000) / 10000) * 10)));
    image.close();
    frames.push(g.getImageData(0, 0, SIZE, SIZE));
  }
  return { frames, delays };
}

/** Animiertes Widget: Zustand beobachten, je Zustand eine Schleife rendern, abspielen und ans Gerät geben. */
function startAnimated(slot: Slot, gen: number): void {
  const mod = slot.mod!;
  const n = Math.max(1, Math.min(MAX_FRAMES, Math.round(mod.frames ?? 16)));
  const delay = Math.min(1000, Math.max(20, Math.round((mod.delay ?? 100) / 10) * 10));
  const gap = mod.sendGap ?? 4000;
  const cache = new Map<string, { frames: ImageData[]; delays: number[] }>();
  let shown = '';
  let sent = '';
  let busy = false;
  let lastSend = 0;
  let k = 0;

  const play = () => {
    if (slot.gen !== gen) return;
    const loop = cache.get(shown);
    const i = loop ? k % loop.frames.length : 0;
    if (loop) slot.g.putImageData(loop.frames[i], 0, 0);
    k++;
    slot.timer = window.setTimeout(play, loop ? loop.delays[i] : delay);
  };

  const check = async () => {
    if (slot.gen !== gen) return;
    try {
      const ctx = makeContext(slot);
      const state = String(mod.state ? mod.state(ctx) : 'standard');
      // Optionen und Schrift gehören zum Schlüssel: ändert sich etwas, wird neu gerendert und gesendet
      const key = mod.gifs ? state : `${state}|${JSON.stringify(ctx.options)}|${ctx.font}`;
      if (!cache.has(key) && mod.gifs) {
        const file = mod.gifs[state];
        if (!file) throw new Error(`kein GIF für Zustand „${state}“`);
        setStatus(slot, `Lese ${file} …`);
        const loop = await readGifLoop(file);
        if (slot.gen !== gen) return;
        cache.set(key, loop);
      } else if (!cache.has(key)) {
        const frames: ImageData[] = [];
        for (let i = 0; i < n; i++) {
          slot.g.save();
          slot.g.fillStyle = '#000';
          slot.g.fillRect(0, 0, SIZE, SIZE);
          mod.drawFrame!(slot.g, ctx, state, i, n);
          slot.g.restore();
          frames.push(slot.g.getImageData(0, 0, SIZE, SIZE));
        }
        cache.set(key, { frames, delays: frames.map(() => delay) });
        // Zustände mit wechselndem Inhalt (z.B. Nachrichten) würden den Speicher sonst endlos füllen
        for (const old of cache.keys()) {
          if (cache.size <= 4) break;
          if (old !== key && old !== shown) cache.delete(old);
        }
      }
      if (key !== shown) {
        shown = key;
        k = 0;
      }
      if (shown !== sent && !busy && Date.now() - lastSend >= gap) {
        if (!config.live || !config.deviceIp) {
          setStatus(slot, `Vorschau: ${state}`);
        } else {
          busy = true;
          const sending = shown;
          setStatus(slot, `Sende „${state}“ …`);
          const loop = cache.get(sending)!;
          const res = await api.playAnimation(slot.index, loop.frames.map((d) => new Uint8Array(d.data.buffer)), loop.delays);
          busy = false;
          lastSend = Date.now();
          if (slot.gen !== gen) return;
          if (res.ok) {
            sent = sending;
            setStatus(slot, `„${state}“ gesendet ${new Date().toLocaleTimeString()} (${Math.round(res.bytes / 1024)} kB)`);
          } else {
            setStatus(slot, `Senden fehlgeschlagen: ${res.error}`, true);
          }
        }
      }
    } catch (e: any) {
      setStatus(slot, `Widget-Fehler: ${e.message ?? e}`, true);
    }
    if (slot.gen === gen) slot.gapTimer = window.setTimeout(check, Math.max(100, typeof mod.interval === 'number' ? mod.interval : 500));
  };

  play();
  check();
}

function startSlot(slot: Slot): void {
  slot.gen++;
  slot.crop = undefined;
  slot.resendRight = undefined;
  slot.canvas.classList.remove('crop');
  clearTimeout(slot.timer);
  clearTimeout(slot.gapTimer);
  slot.state = {};
  slot.pending = null;
  slot.sentHash = -1;
  const id = config.screens[slot.index].widget;
  slot.mod = id ? modules.get(id) ?? null : null;
  buildOptions(slot);
  slot.g.fillStyle = '#000';
  slot.g.fillRect(0, 0, SIZE, SIZE);
  if (id === IMAGE_ID) {
    startImage(slot, slot.gen).catch((e) => setStatus(slot, `Bild-Fehler: ${e.message ?? e}`, true));
  } else if (id === VIDEO_ID) {
    startVideo(slot, slot.gen).catch((e) => setStatus(slot, `Video-Fehler: ${e.message ?? e}`, true));
  } else if (id === PART_ID) {
    const master = config.screens[slot.index - 1];
    if (master?.widget === VIDEO_ID && master.options.breit) {
      setStatus(slot, `Rechte Hälfte des Videos von Screen ${slot.index}`);
    } else {
      config.screens[slot.index] = { widget: null, font: config.screens[slot.index].font, options: {} };
      persist();
      fillSelect(slot);
      setStatus(slot, 'Gerät zeigt eigenen Inhalt');
    }
  } else if (id === GIF_ID) {
    startGif(slot, slot.gen).catch((e) => setStatus(slot, `GIF-Fehler: ${e.message ?? e}`, true));
  } else if (!id) {
    setStatus(slot, 'Gerät zeigt eigenen Inhalt');
  } else if (!slot.mod) {
    setStatus(slot, `Widget „${id}“: ${moduleErrors.get(id) ?? 'nicht gefunden'}`, true);
  } else {
    setStatus(slot, '');
    if (slot.mod.drawFrame || slot.mod.gifs) startAnimated(slot, slot.gen);
    else tick(slot, slot.gen);
  }
}

/** Bilddatei laden, Ausschnitt zeichnen und als Standbild senden; Ziehen/Mausrad ändert den Ausschnitt. */
async function startImage(slot: Slot, gen: number): Promise<void> {
  const o = config.screens[slot.index].options;
  if (!o.datei) {
    setStatus(slot, 'Noch kein Bild gewählt');
    return;
  }
  const img = new Image();
  img.src = 'file:///' + encodeURI(String(o.datei).replace(/\\/g, '/')).replace(/#/g, '%23').replace(/\?/g, '%3F');
  await new Promise<void>((resolve, reject) => {
    img.onload = () => resolve();
    img.onerror = () => reject(new Error('Datei kann nicht gelesen werden'));
  });
  if (slot.gen !== gen) return;
  const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

  const paint = () => {
    const zoom = clamp(Number(o.zoom) || 1, 1, 8);
    const scale = Math.max(SIZE / img.naturalWidth, SIZE / img.naturalHeight) * zoom;
    const sw = SIZE / scale;
    const sh = SIZE / scale;
    const sx = clamp(Number(o.cx ?? 0.5) * img.naturalWidth - sw / 2, 0, img.naturalWidth - sw);
    const sy = clamp(Number(o.cy ?? 0.5) * img.naturalHeight - sh / 2, 0, img.naturalHeight - sh);
    o.cx = (sx + sw / 2) / img.naturalWidth;
    o.cy = (sy + sh / 2) / img.naturalHeight;
    o.zoom = zoom;
    slot.g.fillStyle = '#000';
    slot.g.fillRect(0, 0, SIZE, SIZE);
    slot.g.drawImage(img, sx, sy, sw, sh, 0, 0, SIZE, SIZE);
    queueFrame(slot); // sendet nur bei geändertem Bild und hält den Mindestabstand ein
    return scale;
  };

  let saveTimer = 0;
  slot.crop = (dx, dy, zoomFactor) => {
    if (slot.gen !== gen) return;
    const scale = Math.max(SIZE / img.naturalWidth, SIZE / img.naturalHeight) * clamp(Number(o.zoom) || 1, 1, 8);
    o.zoom = clamp((Number(o.zoom) || 1) * zoomFactor, 1, 8);
    o.cx = Number(o.cx ?? 0.5) - dx / (scale * img.naturalWidth);
    o.cy = Number(o.cy ?? 0.5) - dy / (scale * img.naturalHeight);
    paint();
    clearTimeout(saveTimer);
    saveTimer = window.setTimeout(persist, 800);
  };
  slot.canvas.classList.add('crop');
  setStatus(slot, '');
  paint();
}

function buildVideoOptions(slot: Slot): void {
  const i = slot.index;
  const o = config.screens[i].options;
  const row = (text: string | HTMLElement, control: HTMLElement) => {
    const label = document.createElement('label');
    label.append(text, control);
    slot.optsEl.append(label);
  };

  const pick = document.createElement('button');
  pick.textContent = 'Video wählen …';
  pick.addEventListener('click', async () => {
    const picked = await api.pickFile('Video', ['mp4', 'webm', 'mov', 'm4v', 'mkv']);
    if (!picked) return;
    o.datei = picked;
    persist();
    startSlot(slot);
  });
  fileRow(slot, o.datei, pick);

  const number = (text: string, key: string, def: number, step: string) => {
    const input = document.createElement('input');
    input.type = 'number';
    input.min = '0';
    input.step = step;
    input.value = String(o[key] ?? def);
    input.addEventListener('change', () => {
      o[key] = Number(input.value);
      persist();
      startSlot(slot);
    });
    row(text, input);
  };
  number('Start (s)', 'start', 0, '0.5');
  number('Dauer (s)', 'dauer', 4, '0.5');
  number('Bilder/s', 'fps', 10, '1');

  const wide = document.createElement('input');
  wide.type = 'checkbox';
  wide.checked = Boolean(o.breit) && config.screens[i + 1]?.widget === PART_ID;
  const last = i + 1 >= slots.length;
  wide.addEventListener('change', () => {
    if (last) {
      // Am letzten Screen gibt es rechts keinen Nachbarn: Das Video zieht einen Screen nach links
      // und dieser Screen wird zur rechten Hälfte.
      config.screens[i - 1] = { widget: VIDEO_ID, font: config.screens[i - 1].font, options: { ...o, breit: true } };
      config.screens[i] = { widget: PART_ID, font: config.screens[i].font, options: {} };
      persist();
      fillSelect(slots[i - 1]);
      fillSelect(slot);
      startSlot(slot);
      startSlot(slots[i - 1]);
      return;
    }
    o.breit = wide.checked;
    const next = slots[i + 1];
    if (wide.checked) {
      // merken, was der Nachbar bisher zeigte, und beim Abschalten wiederherstellen
      if (config.screens[i + 1].widget !== PART_ID) config.screens[i].ersetzt = config.screens[i + 1];
      config.screens[i + 1] = { widget: PART_ID, font: config.screens[i + 1].font, options: {} };
    } else {
      config.screens[i + 1] = config.screens[i].ersetzt ?? { widget: null, font: config.screens[i + 1].font, options: {} };
      delete config.screens[i].ersetzt;
    }
    persist();
    fillSelect(next);
    startSlot(next);
    startSlot(slot);
  });
  row(last ? `über Screen ${i} + ${i + 1}` : `über Screen ${i + 1} + ${i + 2}`, wide);

  if (wide.checked) {
    const offset = document.createElement('input');
    offset.type = 'number';
    offset.step = '10';
    offset.value = String(o.versatz ?? 0);
    offset.title = 'Positiv: rechte Hälfte startet später. Negativ: früher.';
    offset.addEventListener('change', () => {
      o.versatz = Number(offset.value) || 0;
      persist();
      if (slot.resendRight) slot.resendRight();
      else startSlot(slot);
    });
    row('Versatz rechts (ms)', offset);
  }

  const hint = document.createElement('div');
  hint.className = 'hint';
  hint.textContent = 'Ausschnitt: in der Vorschau ziehen, Mausrad zoomt';
  slot.optsEl.append(hint);
}

/** Video-Ausschnitt in Einzelbilder zerlegen, in der App abspielen und als GIF-Schleife ans Gerät geben. */
async function startVideo(slot: Slot, gen: number): Promise<void> {
  const i = slot.index;
  const o = config.screens[i].options;
  if (!o.datei) {
    setStatus(slot, 'Noch kein Video gewählt');
    return;
  }
  const next: Slot | undefined = slots[i + 1];
  const wide = Boolean(o.breit) && config.screens[i + 1]?.widget === PART_ID && !!next;
  const W = wide ? SIZE * 2 : SIZE;

  setStatus(slot, 'Lese Video …');
  const video = document.createElement('video');
  video.muted = true;
  video.preload = 'auto';
  video.src = 'file:///' + encodeURI(String(o.datei).replace(/\\/g, '/')).replace(/#/g, '%23').replace(/\?/g, '%3F');
  await new Promise<void>((resolve, reject) => {
    video.onloadeddata = () => resolve();
    video.onerror = () => reject(new Error('Datei kann nicht gelesen werden (Format nicht unterstützt?)'));
  });
  if (slot.gen !== gen) return;

  const work = document.createElement('canvas');
  work.width = W;
  work.height = SIZE;
  const wg = work.getContext('2d', { willReadFrequently: true })!;
  const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

  const seek = (t: number) =>
    new Promise<void>((resolve) => {
      video.onseeked = () => resolve();
      video.currentTime = clamp(t, 0, Math.max(0, video.duration - 0.05));
    });

  /** Aktuelles Videobild mit dem gewählten Ausschnitt in die Vorschau(en) zeichnen. */
  const paint = () => {
    const vw = video.videoWidth;
    const vh = video.videoHeight;
    const zoom = clamp(Number(o.zoom) || 1, 1, 8);
    const scale = Math.max(W / vw, SIZE / vh) * zoom;
    const sw = W / scale;
    const sh = SIZE / scale;
    const sx = clamp((Number(o.cx ?? 0.5)) * vw - sw / 2, 0, vw - sw);
    const sy = clamp((Number(o.cy ?? 0.5)) * vh - sh / 2, 0, vh - sh);
    // auf den tatsächlich möglichen Ausschnitt zurückschreiben, damit Ziehen am Rand nicht "nachläuft"
    o.cx = (sx + sw / 2) / vw;
    o.cy = (sy + sh / 2) / vh;
    o.zoom = zoom;
    wg.drawImage(video, sx, sy, sw, sh, 0, 0, W, SIZE);
    slot.g.drawImage(work, 0, 0, SIZE, SIZE, 0, 0, SIZE, SIZE);
    if (wide) next!.g.drawImage(work, SIZE, 0, SIZE, SIZE, 0, 0, SIZE, SIZE);
    return scale;
  };

  let run = 0;
  let renderTimer = 0;
  const alive = (my: number) => slot.gen === gen && run === my;

  const render = async () => {
    const my = ++run;
    clearTimeout(slot.timer);
    // GIF kennt Bilddauern nur in 10-ms-Schritten; am Gerät liefen 50 Bilder/s (20 ms) sauber.
    const delay = clamp(Math.round(1000 / (Number(o.fps) || 10) / 10) * 10, 20, 1000);
    const fps = 1000 / delay;
    const start = Math.max(0, Number(o.start) || 0);
    const wanted = Math.max(1, Math.round((Number(o.dauer) || 4) * fps));
    const count = Math.min(wanted, MAX_FRAMES);
    const left: ImageData[] = [];
    const right: ImageData[] = [];
    for (let k = 0; k < count; k++) {
      await seek(start + k / fps);
      if (!alive(my)) return;
      paint();
      left.push(slot.g.getImageData(0, 0, SIZE, SIZE));
      if (wide) right.push(next!.g.getImageData(0, 0, SIZE, SIZE));
      setStatus(slot, `Rendere Bild ${k + 1} von ${count} …`);
    }

    let k = 0;
    const play = () => {
      if (!alive(my)) return;
      slot.g.putImageData(left[k], 0, 0);
      if (wide) next!.g.putImageData(right[k], 0, 0);
      slot.timer = window.setTimeout(play, delay);
      k = (k + 1) % count;
    };
    play();

    const note = wanted > count ? `, gekürzt auf ${count} Bilder` : '';
    if (!config.live || !config.deviceIp) {
      setStatus(slot, `Vorschau (${count} Bilder${note})`);
      return;
    }
    setStatus(slot, 'Sende Animation …');
    const delays = left.map(() => delay);
    const bytes = (list: ImageData[]) => list.map((d) => new Uint8Array(d.data.buffer));
    const results = [await api.playAnimation(i, bytes(left), delays)];
    const sendRight = () => api.playAnimation(i + 1, bytes(right), delays, results[0].startedAt, Number(o.versatz) || 0);
    if (wide && results[0].ok && alive(my)) results.push(await sendRight());
    if (!alive(my)) return;
    const report = () => {
      const failed = results.find((r) => !r.ok);
      if (failed) setStatus(slot, `Senden fehlgeschlagen: ${failed.error}`, true);
      else setStatus(slot, `Video gesendet: ${count} Bilder, ${results.map((r) => Math.round(r.bytes / 1024) + ' kB').join(' + ')}${note}`);
    };
    report();
    if (wide && results[0].ok) {
      // Versatz geändert: beide Hälften neu starten (ohne neu zu rendern), die rechte um den Versatz verschoben
      let busy = false;
      slot.resendRight = async () => {
        if (!alive(my) || busy) return;
        busy = true;
        setStatus(slot, `Sende beide Hälften mit ${Number(o.versatz) || 0} ms Versatz …`);
        results[0] = await api.playAnimation(i, bytes(left), delays);
        if (results[0].ok) results[1] = await sendRight();
        busy = false;
        if (alive(my)) report();
      };
    }
  };

  const crop = (dx: number, dy: number, zoomFactor: number) => {
    if (slot.gen !== gen) return;
    run++; // laufendes Rendern/Abspielen abbrechen
    clearTimeout(slot.timer);
    const scale = paint();
    o.zoom = clamp((Number(o.zoom) || 1) * zoomFactor, 1, 8);
    o.cx = Number(o.cx) - dx / (scale * video.videoWidth);
    o.cy = Number(o.cy) - dy / (scale * video.videoHeight);
    paint();
    setStatus(slot, 'Ausschnitt geändert …');
    clearTimeout(renderTimer);
    renderTimer = window.setTimeout(() => {
      if (slot.gen !== gen) return;
      persist();
      render();
    }, 900);
  };
  slot.crop = crop;
  slot.canvas.classList.add('crop');
  if (wide) {
    next!.crop = crop;
    next!.canvas.classList.add('crop');
  }

  await seek(Math.max(0, Number(o.start) || 0));
  if (slot.gen !== gen) return;
  paint();
  await render();
}

/** GIF lesen, jedes Bild mittig auf 128x128 zuschneiden, in der App abspielen und ans Gerät geben. */
async function startGif(slot: Slot, gen: number): Promise<void> {
  const file = config.screens[slot.index].options.datei;
  if (!file) {
    setStatus(slot, 'Noch keine GIF-Datei gewählt');
    return;
  }
  setStatus(slot, 'Lese GIF …');
  const bytes: Uint8Array = await api.readFile(file);
  const decoder = new (window as any).ImageDecoder({ data: bytes, type: 'image/gif' });
  await decoder.tracks.ready;
  const total: number = decoder.tracks.selectedTrack.frameCount;
  const count = Math.min(total, MAX_FRAMES);
  const images: ImageData[] = [];
  const delays: number[] = [];
  for (let i = 0; i < count; i++) {
    const { image } = await decoder.decode({ frameIndex: i });
    if (slot.gen !== gen) { image.close(); return; }
    const scale = Math.max(SIZE / image.displayWidth, SIZE / image.displayHeight);
    const w = image.displayWidth * scale;
    const h = image.displayHeight * scale;
    slot.g.fillStyle = '#000';
    slot.g.fillRect(0, 0, SIZE, SIZE);
    slot.g.drawImage(image, (SIZE - w) / 2, (SIZE - h) / 2, w, h);
    delays.push(Math.max(20, Math.round((image.duration ?? 100000) / 1000)));
    image.close();
    images.push(slot.g.getImageData(0, 0, SIZE, SIZE));
  }

  let k = 0;
  const play = () => {
    if (slot.gen !== gen) return;
    slot.g.putImageData(images[k], 0, 0);
    slot.timer = window.setTimeout(play, delays[k]);
    k = (k + 1) % count;
  };
  play();

  const note = total > count ? `, gekürzt von ${total} auf ${count} Bilder` : '';
  if (!config.live || !config.deviceIp) {
    setStatus(slot, `Vorschau (${count} Bilder${note})`);
    return;
  }
  setStatus(slot, 'Sende Animation …');
  const res = await api.playAnimation(slot.index, images.map((d) => new Uint8Array(d.data.buffer)), delays);
  if (slot.gen !== gen) return;
  if (res.ok) setStatus(slot, `Animation gesendet: ${count} Bilder, ${Math.round(res.bytes / 1024)} kB${note}`);
  else setStatus(slot, `Senden fehlgeschlagen: ${res.error}`, true);
}

function buildScreens(): void {
  const host = $('screens');
  for (let i = 0; i < config.screens.length; i++) {
    const el = document.createElement('section');
    el.className = 'screen';
    el.innerHTML = `<h3>Screen ${i + 1}</h3><canvas width="${SIZE}" height="${SIZE}"></canvas><select></select><div class="opts"></div><div class="status"></div>`;
    host.append(el);
    const canvas = el.querySelector('canvas')!;
    // Ausschnitt: ziehen verschiebt, Mausrad zoomt (nur wenn das Widget slot.crop anbietet)
    let drag: { x: number; y: number } | null = null;
    const toPixels = () => SIZE / canvas.getBoundingClientRect().width;
    canvas.addEventListener('pointerdown', (e) => {
      if (!slots[i].crop) return;
      drag = { x: e.clientX, y: e.clientY };
      canvas.setPointerCapture(e.pointerId);
    });
    canvas.addEventListener('pointermove', (e) => {
      if (!drag || !slots[i].crop) return;
      slots[i].crop!((e.clientX - drag.x) * toPixels(), (e.clientY - drag.y) * toPixels(), 1);
      drag = { x: e.clientX, y: e.clientY };
    });
    canvas.addEventListener('pointerup', () => (drag = null));
    canvas.addEventListener('wheel', (e) => {
      if (!slots[i].crop) return;
      e.preventDefault();
      slots[i].crop!(0, 0, e.deltaY < 0 ? 1.1 : 1 / 1.1);
    }, { passive: false });
    const slot: Slot = {
      index: i,
      canvas,
      g: canvas.getContext('2d', { willReadFrequently: true })!,
      select: el.querySelector('select')!,
      optsEl: el.querySelector('.opts')!,
      statusEl: el.querySelector('.status')!,
      mod: null, state: {}, gen: 0, timer: 0, sentHash: -1, pending: null, sending: false, lastSendAt: 0, gapTimer: 0,
    };
    slot.select.addEventListener('change', () => {
      const before = config.screens[i];
      // Zwei-Screen-Video auflösen, wenn eine der beiden Hälften etwas anderes bekommt
      if (before.widget === PART_ID && config.screens[i - 1]?.widget === VIDEO_ID) {
        config.screens[i - 1].options.breit = false;
        setTimeout(() => startSlot(slots[i - 1]));
      }
      if (before.widget === VIDEO_ID && config.screens[i + 1]?.widget === PART_ID) {
        config.screens[i + 1] = { widget: null, font: config.screens[i + 1].font, options: {} };
        setTimeout(() => { fillSelect(slots[i + 1]); startSlot(slots[i + 1]); });
      }
      config.screens[i] = { widget: slot.select.value || null, font: config.screens[i].font, options: {} };
      persist();
      startSlot(slot);
    });
    slots.push(slot);
  }
}

function showClaude(): void {
  $('claudeDot').className = `dot ${claude.state}`;
  if (!claude.updatedAt) return;
  const parts = [claude.project, claude.step, claude.activity].filter(Boolean);
  $('claudeLine').textContent = `Claude: ${parts.join(' · ') || claude.state}`;
}

const MOODS: [string, string][] = [
  ['denkt', 'denkt'], ['liest', 'liest'], ['codet', 'codet'], ['wartet', 'wartet'], ['fertig', 'fertig'],
];

/** Lichtzeile: Werte aus der Konfiguration (beim ersten Mal vom Gerät), jede Änderung geht über persist() an den Hauptprozess. */
async function setupLight(): Promise<void> {
  const info = $('lightInfo');
  api.on('light', (text: string) => { info.textContent = text; });
  const res = await api.lightInit();
  info.textContent = res.status || '';
  if (!res.light) {
    $('light').querySelectorAll('input, select').forEach((el) => ((el as HTMLInputElement).disabled = true));
    return;
  }
  config.light = res.light;
  const l = config.light!;
  const on = $<HTMLInputElement>('lightOn');
  const color = $<HTMLInputElement>('lightColor');
  const bright = $<HTMLInputElement>('lightBrightness');
  const effect = $<HTMLSelectElement>('lightEffect');
  const cycle = $<HTMLInputElement>('lightCycle');
  const follow = $<HTMLInputElement>('lightClaude');
  const moods = $('lightMoods');
  for (let i = 0; i < 12; i++) effect.add(new Option(String(i), String(i)));
  on.checked = l.an;
  color.value = l.farbe;
  bright.value = String(l.helligkeit);
  effect.value = String(l.effekt);
  cycle.checked = l.farbwechsel;
  follow.checked = l.claude;
  for (const [key, label] of MOODS) {
    const lab = document.createElement('label');
    const input = document.createElement('input');
    input.type = 'color';
    input.value = l.farben[key];
    input.addEventListener('input', () => { l.farben[key] = input.value; persist(); });
    lab.append(label, input);
    moods.append(lab);
  }
  const showMoods = () => { moods.style.display = l.claude ? 'flex' : 'none'; };
  showMoods();
  on.addEventListener('change', () => { l.an = on.checked; persist(); });
  color.addEventListener('input', () => { l.farbe = color.value; persist(); });
  bright.addEventListener('change', () => { l.helligkeit = Number(bright.value); persist(); });
  effect.addEventListener('change', () => { l.effekt = Number(effect.value); persist(); });
  cycle.addEventListener('change', () => { l.farbwechsel = cycle.checked; persist(); });
  follow.addEventListener('change', () => { l.claude = follow.checked; showMoods(); persist(); });
}

async function init(): Promise<void> {
  const state = await api.getState();
  config = state.config;
  claude = state.claude;
  fonts = state.fonts;
  await loadModules(state.widgets);
  buildScreens();
  for (const slot of slots) { fillSelect(slot); startSlot(slot); }
  showClaude();

  const ip = $<HTMLInputElement>('ip');
  const brightness = $<HTMLInputElement>('brightness');
  const live = $<HTMLInputElement>('live');
  const info = $('deviceInfo');
  ip.value = config.deviceIp;
  brightness.value = String(config.brightness);
  live.checked = config.live;

  const resend = () => { for (const s of slots) { s.sentHash = -1; } };
  ip.addEventListener('change', () => { config.deviceIp = ip.value.trim(); persist(); resend(); });
  live.addEventListener('change', () => { config.live = live.checked; persist(); resend(); });
  brightness.addEventListener('change', async () => {
    config.brightness = Number(brightness.value);
    persist();
    const res = await api.setBrightness(config.brightness);
    info.textContent = res.ok ? `Helligkeit ${config.brightness} %` : `Helligkeit: ${res.error}`;
  });
  $('discover').addEventListener('click', async () => {
    info.textContent = 'Suche …';
    try {
      const devices = await api.discover();
      if (!devices.length) { info.textContent = 'Kein Gerät gefunden'; return; }
      ip.value = config.deviceIp = devices[0].DevicePrivateIP;
      persist();
      resend();
      info.textContent = `${devices[0].DeviceName} gefunden`;
    } catch (e: any) {
      info.textContent = `Suche fehlgeschlagen: ${e.message ?? e}`;
    }
  });
  $('openWidgets').addEventListener('click', () => api.openWidgets());
  // Alles erneut senden, z.B. nachdem am Gerät selbst die Anzeige umgestellt wurde
  $('syncAll').addEventListener('click', () => {
    for (const slot of slots) startSlot(slot);
  });

  api.on('fonts', (list: string[]) => { fonts = list; for (const slot of slots) buildOptions(slot); });
  api.on('claude', (s: any) => { claude = s; showClaude(); });
  api.on('widgets', async (list: { id: string; source: string }[]) => {
    await loadModules(list);
    for (const slot of slots) { fillSelect(slot); startSlot(slot); }
  });

  setupLight();

  const pollSys = async () => { sys = await api.sysInfo(); };
  pollSys();
  setInterval(pollSys, 5000);
}

init();
