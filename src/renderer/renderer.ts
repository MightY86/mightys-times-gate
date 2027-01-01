// UI + widget runtime. Each widget draws onto a 128x128 canvas;
// changed images are sent to the device via the main process.

type OptionValue = string | number | boolean;
type Lang = 'en' | 'de';
/** Text in several languages, e.g. { en: 'Clock', de: 'Uhr' }. */
type Localized = string | Partial<Record<Lang, string>>;

interface WidgetModule {
  name?: Localized;
  /** Display names for options: { minutes: { en: 'Minutes', de: 'Minuten' } }. Defaults to the option key. */
  labels?: Record<string, Localized>;
  /** false: the widget draws no text, so no font selection is shown. */
  font?: boolean;
  /** Milliseconds between two draw() calls (default 1000). */
  interval?: number | ((ctx: WidgetContext) => number);
  /** Minimum gap in ms between two images sent to the device (default 3000). Images are only sent when they changed anyway. */
  sendGap?: number;
  /** Configurable values with their defaults. */
  options?: Record<string, OptionValue>;
  /** Options chosen via a dialog instead of typed: { folder: 'folder' }. */
  pick?: Record<string, 'folder'>;
  /** Options with a fixed set of choices (dropdown): { theme: ['Simple', 'Cyberpunk'] }. */
  choices?: Record<string, string[]>;
  /** Still-image widget: drawn every `interval` ms, sent only when the image changed. */
  draw?(g: CanvasRenderingContext2D, ctx: WidgetContext): void | Promise<void>;
  /**
   * Animated widget (instead of draw): state() names the current state, drawFrame() draws frame k of n
   * of the endless loop for that state. On every state change the matching loop is sent to the device.
   */
  state?(ctx: WidgetContext): string;
  drawFrame?(g: CanvasRenderingContext2D, ctx: WidgetContext, state: string, k: number, n: number): void;
  /** Frames per loop (default 16) and duration of one frame in ms (default 100, in 10 ms steps). */
  frames?: number;
  delay?: number;
  /**
   * Animated widget from ready-made GIF files (instead of drawFrame): state → file, relative to the widgets folder.
   * Each frame is center-cropped to 128x128; frame count and speed come from the file.
   */
  gifs?: Record<string, string>;
  /** Building blocks for the ESP32 station, which then draws the widget itself while the PC is off (see template.ts). */
  station?(g: CanvasRenderingContext2D, ctx: WidgetContext): StationTemplate | null | Promise<StationTemplate | null>;
}

interface WidgetContext {
  now: Date;
  /** Language chosen in the app ('en' or 'de'). */
  lang: Lang;
  /** Matching locale for dates and numbers, e.g. 'en-US' or 'de-DE'. */
  locale: string;
  /** Picks the text for the current language: ctx.t({ en: 'Loading', de: 'Lade' }). */
  t(text: Localized): string;
  size: number;
  screen: number;
  /** Persists between draw() calls. */
  state: Record<string, any>;
  options: Record<string, OptionValue>;
  /** Font chosen for this screen, e.g. g.font = `bold 20px "${ctx.font}"`. */
  font: string;
  claude: any;
  codex: any;
  sys: { cpu: number; memUsed: number; memTotal: number };
  fetchText(url: string): Promise<string>;
  fetchJson(url: string): Promise<any>;
  /** Reachability of a web address: { ok, status, ms, error } (status 0 = no answer). */
  httpStatus(url: string): Promise<{ ok: boolean; status: number; ms: number; error: string }>;
  /** CPU and GPU temperature in °C: { cpu, cpuSource: 'lhm' | 'acpi', gpu, gpuName, gpuLoad, gpuFan, gpuPower }. */
  temps(): Promise<any>;
  /** Status of a local Git repo; fetchMinutes > 0 fetches from the remote at most that often. */
  git(dir: string, fetchMinutes?: number): Promise<any>;
  youtube(channel: string, seconds: number, forStation?: boolean): Promise<any>;
  /** Wraps text to maxWidth pixels (using the currently set font). */
  wrap(text: string, maxWidth: number): string[];
}

interface ScreenConfig {
  widget: string | null;
  font?: string;
  options: Record<string, OptionValue>;
  /** What the right-hand neighbor showed before a two-screen video took it over. */
  replaced?: ScreenConfig;
}
interface Config {
  autoRestart?: boolean;
  deviceIp: string; devicePort: number; brightness: number; live: boolean; claudePort: number;
  language?: Lang;
  screens: ScreenConfig[];
  light?: LightConfig;
  station?: { enabled?: boolean; address: string; idle: (IdleContent | null)[]; display?: number };
  night?: NightConfig;
}
interface NightConfig {
  enabled: boolean; rules: { days: number[]; from: string; to: string }[]; screens: 'off' | 'dim'; dim: number; light: boolean;
  /** Older configurations: one span for every day. */
  from?: string; to?: string;
}
interface LightConfig {
  on: boolean; brightness: number; color: string; effect: number; colorCycle: boolean;
  followClaude: boolean; agent?: 'Claude' | 'Codex'; colors: Record<string, string>; idleAfter: number;
}

/** What the station shows on a screen while the PC is off. */
type IdleContent = 'live' | 'last' | 'off';

interface Slot {
  index: number;
  idleSelect: HTMLSelectElement;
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
  sendingHash?: number;
  /** Pan/zoom the crop region (set by the video and image widgets). */
  crop?: (dx: number, dy: number, zoom: number) => void;
  /** Resend both halves of a two-screen video without re-rendering (after the offset changed). */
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
let codex = { ...claude };
let sys = { cpu: 0, memUsed: 0, memTotal: 1 };
/** Built-in widget: plays a GIF file (no draw(); the device plays the animation itself). */
const GIF_ID = '@gif';
// Tested on the device: 600 frames / 3.8 MB play through cleanly, 1200 frames / 7.6 MB jump back early.
const MAX_FRAMES = 600;
/** Built-in widget: a cropped section of a video as a loop, optionally spanning this and the next screen. */
const VIDEO_ID = '@video';
/** Marks the screen that shows the right half of a two-screen video. */
const PART_ID = '@part';
/** Built-in widget: a still image from an image file, crop region selectable. */
const IMAGE_ID = '@image';
const DEFAULT_FONT = 'Segoe UI';
let fonts: string[] = [DEFAULT_FONT];
const modules = new Map<string, WidgetModule>();
const moduleErrors = new Map<string, string>();
const slots: Slot[] = [];

/** Source of every widget at the last load, to tell which widgets a change in the folder affects. */
let widgetSources = new Map<string, string>();

/** Imports all widgets; returns the ids whose source is new, changed or gone since the last load. */
async function loadModules(list: { id: string; source: string }[]): Promise<Set<string>> {
  const next = new Map(list.map((w) => [w.id, w.source]));
  const changed = new Set<string>();
  for (const id of new Set([...widgetSources.keys(), ...next.keys()])) {
    if (widgetSources.get(id) !== next.get(id)) changed.add(id);
  }
  widgetSources = next;
  modules.clear();
  moduleErrors.clear();
  for (const w of list) {
    const url = URL.createObjectURL(new Blob([w.source], { type: 'text/javascript' }));
    try {
      const m = await import(url);
      if (typeof m.default?.draw !== 'function' && typeof m.default?.drawFrame !== 'function' && !m.default?.gifs) {
        throw new Error(ui('widgetShape'));
      }
      modules.set(w.id, m.default);
    } catch (e: any) {
      moduleErrors.set(w.id, String(e.message ?? e));
    } finally {
      URL.revokeObjectURL(url);
    }
  }
  return changed;
}

const lang = (): Lang => (config.language === 'de' ? 'de' : 'en');
const LOCALES: Record<Lang, string> = { en: 'en-US', de: 'de-DE' };

/** Text for the current language (falls back to English, then to any given text). */
function tr(text: Localized | undefined): string {
  if (text == null || typeof text === 'string') return text ?? '';
  return text[lang()] ?? text.en ?? Object.values(text)[0] ?? '';
}

function persist(): void {
  api.saveConfig(config);
  scheduleTemplates();
}

/** The optional ESP32 station is used (opt-in; older configurations: when an address is set). */
function stationOn(): boolean {
  const st = config.station;
  return !!st && (st.enabled ?? !!st.address);
}

/** Default for the station: draw the widget live if it can, otherwise keep its last image. */
function idleOf(slot: Slot): IdleContent {
  const v = config.station?.idle?.[slot.index];
  if (v === 'off' || v === 'last') return v;
  return slot.mod?.station ? 'live' : 'last';
}

/** After the widget changed: offer "live" only if it supports it. */
function syncIdle(slot: Slot): void {
  const live = slot.idleSelect.querySelector<HTMLOptionElement>('option[value=live]')!;
  live.disabled = !slot.mod?.station;
  slot.idleSelect.value = idleOf(slot);
}

let templateTimer = 0;
/** Screens whose widget could be live but had no data yet (e.g. the feed is still loading). */
const templateMissing = new Set<number>();
/** Build the station's building blocks of all screens shown live (the main process only uploads changed ones). */
function scheduleTemplates(): void {
  clearTimeout(templateTimer);
  templateTimer = window.setTimeout(async () => {
    if (!stationOn() || !config.station?.address) return;
    for (const slot of slots) {
      let bytes: Uint8Array | null = null;
      if (slot.mod?.station && idleOf(slot) === 'live') {
        try {
          const g = canvas2d(SIZE, SIZE);
          const tpl = await slot.mod.station(g, makeContext(slot, g));
          if (tpl) bytes = buildStationTemplate(tpl);
          if (tpl) templateMissing.delete(slot.index);
          else templateMissing.add(slot.index);
        } catch (e: any) {
          console.error(`Screen ${slot.index + 1}: station building blocks failed: ${e.message ?? e}`);
        }
      }
      api.stationTemplate(slot.index, bytes);
    }
  }, 2000);
}

function setStatus(slot: Slot, text: string, err = false): void {
  slot.statusEl.textContent = text;
  slot.statusEl.classList.toggle('err', err);
}

function fillSelect(slot: Slot): void {
  const current = config.screens[slot.index].widget;
  slot.select.innerHTML = '';
  slot.select.add(new Option(ui('nothing'), ''));
  slot.select.add(new Option(ui('imageFile'), IMAGE_ID));
  slot.select.add(new Option(ui('gifFile'), GIF_ID));
  slot.select.add(new Option(ui('videoFile'), VIDEO_ID));
  if (current === PART_ID) slot.select.add(new Option(ui('rightHalf'), PART_ID));
  for (const [id, mod] of modules) slot.select.add(new Option(tr(mod.name) || id, id));
  for (const id of moduleErrors.keys()) slot.select.add(new Option(ui('widgetFailed', id), id));
  slot.select.value = current ?? '';
}

/** File name, truncated with … when space is short (full path in the tooltip). */
function fileName(file: unknown): HTMLElement {
  const span = document.createElement('span');
  span.className = 'name';
  span.textContent = file ? String(file).split(/[\\/]/).pop()! : ui('noFile');
  span.title = file ? String(file) : '';
  return span;
}

/** Row "file name, with the picker button below". */
function fileRow(slot: Slot, file: unknown, button: HTMLElement): void {
  const box = document.createElement('div');
  box.className = 'file';
  box.append(fileName(file), button);
  slot.optsEl.append(box);
}

function buildOptions(slot: Slot): void {
  slot.optsEl.innerHTML = '';
  if (config.screens[slot.index].widget === 'youtube') {
    const button = document.createElement('button');
    button.textContent = ui('youtubeKey');
    button.addEventListener('click', async () => {
      $<HTMLInputElement>('youtubeKey').value = '';
      $('youtubeError').textContent = '';
      $('youtubeRemove').hidden = !(await api.youtubeConfigured());
      $<HTMLDialogElement>('youtubeDialog').showModal();
    });
    slot.optsEl.append(button);
  }
  if (config.screens[slot.index].widget === IMAGE_ID) {
    const o = config.screens[slot.index].options;
    const button = document.createElement('button');
    button.textContent = ui('pickImage');
    button.title = ui('pickImageTitle');
    button.addEventListener('click', async () => {
      const picked = await api.pickFile(ui('filterImage'), ['png', 'jpg', 'jpeg', 'webp', 'bmp', 'gif']);
      if (!picked) return;
      config.screens[slot.index].options = { file: picked };
      persist();
      startSlot(slot);
    });
    fileRow(slot, o.file, button);
    const hint = document.createElement('div');
    hint.className = 'hint';
    hint.textContent = ui('cropHint');
    slot.optsEl.append(hint);
    return;
  }
  if (config.screens[slot.index].widget === VIDEO_ID) {
    buildVideoOptions(slot);
    return;
  }
  if (config.screens[slot.index].widget === GIF_ID) {
    const file = String(config.screens[slot.index].options.file ?? '');
    const button = document.createElement('button');
    button.textContent = ui('pickGif');
    button.title = ui('pickGifTitle');
    button.addEventListener('click', async () => {
      const picked = await api.pickFile('GIF', ['gif']);
      if (!picked) return;
      config.screens[slot.index].options.file = picked;
      persist();
      startSlot(slot);
    });
    fileRow(slot, file, button);
    return;
  }
  if (slot.mod && slot.mod.font !== false) {
    const label = document.createElement('label');
    label.append(ui('font'));
    const select = document.createElement('select');
    const current = config.screens[slot.index].font ?? DEFAULT_FONT;
    for (const f of fonts.includes(current) ? fonts : [current, ...fonts]) {
      const opt = new Option(f, f);
      opt.style.fontFamily = `"${f}"`; // each entry rendered in its own font
      opt.style.fontSize = '15px';
      select.add(opt);
    }
    select.value = current;
    select.style.fontFamily = `"${current}"`;
    select.addEventListener('change', () => {
      config.screens[slot.index].font = select.value;
      select.style.fontFamily = `"${select.value}"`;
      persist();
      redraw(slot);
    });
    label.append(select);
    slot.optsEl.append(label);
  }
  const defaults = slot.mod?.options ?? {};
  const values = config.screens[slot.index].options;
  for (const [key, def] of Object.entries(defaults)) {
    if (slot.mod?.pick?.[key] === 'folder') {
      const button = document.createElement('button');
      button.textContent = ui('pickFolder');
      button.title = ui('pickFolderTitle');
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
      label.append(tr(slot.mod?.labels?.[key]) || key);
      const select = document.createElement('select');
      for (const c of list) select.add(new Option(c, c));
      select.value = String(values[key] ?? def);
      select.addEventListener('change', () => {
        values[key] = select.value;
        persist();
        redraw(slot);
      });
      label.append(select);
      slot.optsEl.append(label);
      continue;
    }
    const label = document.createElement('label');
    label.append(tr(slot.mod?.labels?.[key]) || key);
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
      redraw(slot);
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
    // hard-break overlong words (paths etc.)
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
    lang: lang(),
    locale: LOCALES[lang()],
    t: tr,
    size: SIZE,
    screen: slot.index,
    state: slot.state,
    options: { ...(slot.mod?.options ?? {}), ...config.screens[slot.index].options },
    font: config.screens[slot.index].font ?? DEFAULT_FONT,
    claude, codex,
    sys,
    fetchText: (url) => api.fetchText(url),
    fetchJson: async (url) => JSON.parse(await api.fetchText(url)),
    httpStatus: (url) => api.httpStatus(url),
    git: (dir, fetchMinutes = 0) => api.gitInfo(dir, fetchMinutes),
    youtube: (channel, seconds, forStation) => api.youtubeStats(channel, seconds, forStation),
    temps: () => api.temps(),
    wrap: (text, maxWidth) => wrapText(g, text, maxWidth),
  };
}

function hashBytes(bytes: Uint8ClampedArray): number {
  let h = 2166136261;
  for (let i = 0; i < bytes.length; i++) h = Math.imul(h ^ bytes[i], 16777619);
  return h >>> 0;
}

// Keep the work in the renderer until the previous device acknowledgement. Map.set
// replaces a waiting widget in place, so frequent updates cannot jump the line.
const waitingUploads = new Map<number, () => Promise<void>>();
let uploading = false;
let uploadsPaused = false;

function queueUpload(lcd: number, run: () => Promise<void>): void {
  waitingUploads.set(lcd, run);
  if (!uploading && !uploadsPaused) void drainUploads();
}

async function drainUploads(): Promise<void> {
  uploading = true;
  try {
    while (waitingUploads.size && !uploadsPaused) {
      const [lcd, run] = waitingUploads.entries().next().value!;
      waitingUploads.delete(lcd);
      if (!config.live || !config.deviceIp) continue;
      try {
        await run();
      } catch (error) {
        console.error('Screen upload failed', lcd + 1, error);
      }
    }
  } finally {
    uploading = false;
  }
}

function queueFrame(slot: Slot): void {
  if (slot.g.isContextLost?.()) return;
  const hash = hashBytes(slot.g.getImageData(0, 0, SIZE, SIZE).data);
  if (hash === (slot.sendingHash ?? slot.sentHash)) {
    slot.pending = null; // compare with what will be on screen after the current upload
    waitingUploads.delete(slot.index);
    return;
  }
  if (slot.pending?.hash === hash) {
    pump(slot);
    return;
  }
  // The Times Gate expects JPEG (Base64), not raw RGB data like the Pixoo-64.
  const jpeg = slot.canvas.toDataURL("image/jpeg", 0.95).split(",")[1];
  slot.pending = { jpeg, hash };
  pump(slot);
}

/** Always sends only the newest image; images that pile up during an upload are skipped. */
function pump(slot: Slot): void {
  if (slot.sendingHash !== undefined || !slot.pending) return;
  if (!config.live || !config.deviceIp) {
    setStatus(slot, config.deviceIp ? ui('previewLiveOff') : ui('previewNoDevice'));
    return;
  }
  // Respect the widget's minimum gap: if the last send was long enough ago, the image goes out
  // immediately, otherwise only once the gap expires – but then with the newest state.
  const wait = slot.lastSendAt + (slot.mod?.sendGap ?? DEFAULT_SEND_GAP_MS) - Date.now();
  if (wait > 0) {
    clearTimeout(slot.gapTimer);
    slot.gapTimer = window.setTimeout(() => pump(slot), wait);
    return;
  }
  queueUpload(slot.index, () => sendPendingFrame(slot));
}

async function sendPendingFrame(slot: Slot): Promise<void> {
  const frame = slot.pending;
  if (!frame) return;
  slot.pending = null;
  const gen = slot.gen;
  slot.sendingHash = frame.hash;
  slot.lastSendAt = Date.now();
  const res = await api.sendFrame(slot.index, frame.jpeg).catch((e: Error) => ({ ok: false, error: e.message }));
  slot.sendingHash = undefined;
  if (slot.gen !== gen) {
    slot.sentHash = -1;
    if (slot.pending) pump(slot);
    return;
  }
  if (res.ok) {
    slot.sentHash = frame.hash;
    setStatus(slot, ui('sentAt', new Date().toLocaleTimeString(), res.ms));
  } else {
    slot.sentHash = -1; // a timeout may still have changed the screen
    setStatus(slot, ui('sendFailed', res.error), true);
  }
  if (slot.pending) pump(slot);
}

/**
 * An option or the font changed: draw a still-image widget right away instead of waiting for its interval
 * (animated widgets notice the change on their next state check anyway).
 */
function redraw(slot: Slot): void {
  if (!slot.mod?.draw || slot.mod.drawFrame || slot.mod.gifs) return;
  slot.gen++; // a draw that is still running must not start a second loop
  clearTimeout(slot.timer);
  tick(slot, slot.gen);
}

async function tick(slot: Slot, gen: number): Promise<void> {
  if (slot.gen !== gen || !slot.mod) return;
  // Draw into a buffer and only show the finished image – otherwise the preview flickers
  // while a widget waits for data in draw().
  const buffer = document.createElement('canvas');
  buffer.width = buffer.height = SIZE;
  const g = buffer.getContext('2d', { willReadFrequently: true })!;
  try {
    g.save();
    g.fillStyle = '#000';
    g.fillRect(0, 0, SIZE, SIZE);
    await slot.mod.draw!(g, makeContext(slot, g));
    g.restore();
    if (slot.gen !== gen) return;
    if (g.isContextLost()) throw new Error("Canvas context lost");
    slot.g.drawImage(buffer, 0, 0);
    queueFrame(slot);
  } catch (e: any) {
    g.restore();
    setStatus(slot, ui('widgetError', e.message ?? e), true);
  }
  if (slot.gen === gen) {
    const iv = slot.mod.interval;
    const wait = typeof iv === 'function' ? Number(iv(makeContext(slot))) || 1000 : iv ?? 1000;
    slot.timer = window.setTimeout(() => tick(slot, gen), Math.max(100, wait));
  }
}

/** Read a GIF from the widgets folder and center-crop each frame to 128x128. */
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

/** Animated widget: watch the state, render one loop per state, play it and hand it to the device. */
function startAnimated(slot: Slot, gen: number): void {
  const mod = slot.mod!;
  const n = Math.max(1, Math.min(MAX_FRAMES, Math.round(mod.frames ?? 16)));
  const delay = Math.min(1000, Math.max(20, Math.round((mod.delay ?? 100) / 10) * 10));
  const gap = mod.sendGap ?? 4000;
  const cache = new Map<string, { frames: ImageData[]; delays: number[] }>();
  let shown = '';
  let sent = '';
  let desired = '';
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
      // Options and font are part of the key: if anything changes, it is re-rendered and resent
      const key = mod.gifs ? state : `${state}|${JSON.stringify(ctx.options)}|${ctx.font}|${ctx.lang}`;
      desired = key;
      if (key === sent) waitingUploads.delete(slot.index);
      if (!cache.has(key) && mod.gifs) {
        const file = mod.gifs[state];
        if (!file) throw new Error(ui('noGifForState', state));
        setStatus(slot, ui('readingFile', file));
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
        // States with changing content (e.g. messages) would otherwise fill memory endlessly
        for (const old of cache.keys()) {
          if (cache.size <= 4) break;
          if (old !== key && old !== shown) cache.delete(old);
        }
      }
      if (key !== shown) {
        shown = key;
        k = 0;
      }
      // Show the state only if it is a short name (e.g. "thinking"), not content such as a feed's headlines
      const label = state.length <= 24 && !/[{\n]/.test(state) ? state : '';
      if (shown !== sent && !busy && Date.now() - lastSend >= gap) {
        if (!config.live || !config.deviceIp) {
          setStatus(slot, label ? ui('previewState', label) : config.deviceIp ? ui('previewLiveOff') : ui('previewNoDevice'));
        } else {
          queueUpload(slot.index, async () => {
            if (slot.gen !== gen || desired !== key) return;
            busy = true;
            try {
              setStatus(slot, label ? ui('sendingState', label) : ui('sendingAnimation'));
              const loop = cache.get(key)!;
              const res = await api.playAnimation(slot.index, loop.frames.map((d) => new Uint8Array(d.data.buffer)), loop.delays);
              if (slot.gen !== gen) return;
              if (!res.ok) throw new Error(res.error);
              sent = key;
              const time = new Date().toLocaleTimeString();
              const kb = Math.round(res.bytes / 1024);
              setStatus(slot, label ? ui('stateSent', label, time, kb) : ui('sentKb', time, kb));
            } catch (e: any) {
              sent = ''; // after a timeout the device may have switched images
              if (slot.gen === gen) setStatus(slot, ui('sendFailed', e.message), true);
            } finally {
              busy = false;
              lastSend = Date.now();
            }
          });
        }
      }
    } catch (e: any) {
      setStatus(slot, ui('widgetError', e.message ?? e), true);
    }
    if (slot.gen === gen) slot.gapTimer = window.setTimeout(check, Math.max(100, typeof mod.interval === 'number' ? mod.interval : 500));
  };

  play();
  check();
}

function startSlot(slot: Slot): void {
  waitingUploads.delete(slot.index);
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
  syncIdle(slot);
  slot.g.fillStyle = '#000';
  slot.g.fillRect(0, 0, SIZE, SIZE);
  if (id === IMAGE_ID) {
    startImage(slot, slot.gen).catch((e) => setStatus(slot, ui('imageError', e.message ?? e), true));
  } else if (id === VIDEO_ID) {
    startVideo(slot, slot.gen).catch((e) => setStatus(slot, ui('videoError', e.message ?? e), true));
  } else if (id === PART_ID) {
    const master = config.screens[slot.index - 1];
    if (master?.widget === VIDEO_ID && master.options.wide) {
      setStatus(slot, ui('rightHalfOf', slot.index));
    } else {
      config.screens[slot.index] = { widget: null, font: config.screens[slot.index].font, options: {} };
      persist();
      fillSelect(slot);
      setStatus(slot, ui('deviceOwn'));
    }
  } else if (id === GIF_ID) {
    startGif(slot, slot.gen).catch((e) => setStatus(slot, ui('gifError', e.message ?? e), true));
  } else if (!id) {
    setStatus(slot, ui('deviceOwn'));
  } else if (!slot.mod) {
    setStatus(slot, ui('widgetMissing', id, moduleErrors.get(id) ?? ui('notFound')), true);
  } else {
    setStatus(slot, '');
    if (slot.mod.drawFrame || slot.mod.gifs) startAnimated(slot, slot.gen);
    else tick(slot, slot.gen);
  }
}

/** Load an image file, draw the crop region and send it as a still image; dragging/mouse wheel changes the crop. */
async function startImage(slot: Slot, gen: number): Promise<void> {
  const o = config.screens[slot.index].options;
  if (!o.file) {
    setStatus(slot, ui('noImage'));
    return;
  }
  const img = new Image();
  img.src = 'file:///' + encodeURI(String(o.file).replace(/\\/g, '/')).replace(/#/g, '%23').replace(/\?/g, '%3F');
  await new Promise<void>((resolve, reject) => {
    img.onload = () => resolve();
    img.onerror = () => reject(new Error(ui('cannotRead')));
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
    queueFrame(slot); // sends only if the image changed and respects the minimum gap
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
  pick.textContent = ui('pickVideo');
  pick.title = ui('pickVideoTitle');
  pick.addEventListener('click', async () => {
    const picked = await api.pickFile(ui('filterVideo'), ['mp4', 'webm', 'mov', 'm4v', 'mkv']);
    if (!picked) return;
    o.file = picked;
    persist();
    startSlot(slot);
  });
  fileRow(slot, o.file, pick);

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
  number(ui('start'), 'start', 0, '0.5');
  number(ui('duration'), 'duration', 4, '0.5');
  number(ui('fps'), 'fps', 10, '1');

  const wide = document.createElement('input');
  wide.type = 'checkbox';
  wide.checked = Boolean(o.wide) && config.screens[i + 1]?.widget === PART_ID;
  const last = i + 1 >= slots.length;
  wide.addEventListener('change', () => {
    if (last) {
      // The last screen has no right-hand neighbor: the video moves one screen to the left
      // and this screen becomes the right half.
      config.screens[i - 1] = { widget: VIDEO_ID, font: config.screens[i - 1].font, options: { ...o, wide: true } };
      config.screens[i] = { widget: PART_ID, font: config.screens[i].font, options: {} };
      persist();
      fillSelect(slots[i - 1]);
      fillSelect(slot);
      startSlot(slot);
      startSlot(slots[i - 1]);
      return;
    }
    o.wide = wide.checked;
    const next = slots[i + 1];
    if (wide.checked) {
      // remember what the neighbor showed so far, and restore it when switched off
      if (config.screens[i + 1].widget !== PART_ID) config.screens[i].replaced = config.screens[i + 1];
      config.screens[i + 1] = { widget: PART_ID, font: config.screens[i + 1].font, options: {} };
    } else {
      config.screens[i + 1] = config.screens[i].replaced ?? { widget: null, font: config.screens[i + 1].font, options: {} };
      delete config.screens[i].replaced;
    }
    persist();
    fillSelect(next);
    startSlot(next);
    startSlot(slot);
  });
  row(last ? ui('spanScreens', i, i + 1) : ui('spanScreens', i + 1, i + 2), wide);

  if (wide.checked) {
    const offset = document.createElement('input');
    offset.type = 'number';
    offset.step = '10';
    offset.value = String(o.offset ?? 0);
    offset.title = ui('offsetTitle');
    offset.addEventListener('change', () => {
      o.offset = Number(offset.value) || 0;
      persist();
      if (slot.resendRight) slot.resendRight();
      else startSlot(slot);
    });
    row(ui('offsetRight'), offset);
  }

  const hint = document.createElement('div');
  hint.className = 'hint';
  hint.textContent = ui('cropHint');
  slot.optsEl.append(hint);
}

/** Split the video section into frames, play it in the app and hand it to the device as a GIF loop. */
async function startVideo(slot: Slot, gen: number): Promise<void> {
  const i = slot.index;
  const o = config.screens[i].options;
  if (!o.file) {
    setStatus(slot, ui('noVideo'));
    return;
  }
  const next: Slot | undefined = slots[i + 1];
  const wide = Boolean(o.wide) && config.screens[i + 1]?.widget === PART_ID && !!next;
  const W = wide ? SIZE * 2 : SIZE;

  setStatus(slot, ui('readingVideo'));
  const video = document.createElement('video');
  video.muted = true;
  video.preload = 'auto';
  video.src = 'file:///' + encodeURI(String(o.file).replace(/\\/g, '/')).replace(/#/g, '%23').replace(/\?/g, '%3F');
  await new Promise<void>((resolve, reject) => {
    video.onloadeddata = () => resolve();
    video.onerror = () => reject(new Error(ui('cannotReadVideo')));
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

  /** Draw the current video frame with the chosen crop region into the preview(s). */
  const paint = () => {
    const vw = video.videoWidth;
    const vh = video.videoHeight;
    const zoom = clamp(Number(o.zoom) || 1, 1, 8);
    const scale = Math.max(W / vw, SIZE / vh) * zoom;
    const sw = W / scale;
    const sh = SIZE / scale;
    const sx = clamp((Number(o.cx ?? 0.5)) * vw - sw / 2, 0, vw - sw);
    const sy = clamp((Number(o.cy ?? 0.5)) * vh - sh / 2, 0, vh - sh);
    // write back the actually possible crop so dragging at the edge does not "lag behind"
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
    // GIF only supports frame durations in 10 ms steps; on the device 50 fps (20 ms) ran cleanly.
    const delay = clamp(Math.round(1000 / (Number(o.fps) || 10) / 10) * 10, 20, 1000);
    const fps = 1000 / delay;
    const start = Math.max(0, Number(o.start) || 0);
    const wanted = Math.max(1, Math.round((Number(o.duration) || 4) * fps));
    const count = Math.min(wanted, MAX_FRAMES);
    const left: ImageData[] = [];
    const right: ImageData[] = [];
    for (let k = 0; k < count; k++) {
      await seek(start + k / fps);
      if (!alive(my)) return;
      paint();
      left.push(slot.g.getImageData(0, 0, SIZE, SIZE));
      if (wide) right.push(next!.g.getImageData(0, 0, SIZE, SIZE));
      setStatus(slot, ui('rendering', k + 1, count));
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

    const note = wanted > count ? ui('shortenedTo', count) : '';
    if (!config.live || !config.deviceIp) {
      setStatus(slot, ui('previewFrames', count, note));
      return;
    }
    const delays = left.map(() => delay);
    const bytes = (list: ImageData[]) => list.map((d) => new Uint8Array(d.data.buffer));
    // Keep both halves together, including when a new offset is requested.
    const send = async () => {
      if (!alive(my)) return;
      setStatus(slot, wide ? ui('sendingBoth', Number(o.offset) || 0) : ui('sendingAnimation'));
      try {
        const results = [await api.playAnimation(i, bytes(left), delays)];
        if (wide && results[0].ok && alive(my) && config.live) {
          results.push(await api.playAnimation(i + 1, bytes(right), delays, results[0].startedAt, Number(o.offset) || 0));
        }
        if (!alive(my)) return;
        const failed = results.find((r) => !r.ok);
        if (failed) throw new Error(failed.error);
        setStatus(slot, ui('videoSent', count, results.map((r) => Math.round(r.bytes / 1024) + ' kB').join(' + '), note));
      } catch (e: any) {
        if (alive(my)) setStatus(slot, ui('sendFailed', e.message), true);
      }
    };
    if (wide) slot.resendRight = () => queueUpload(i, send);
    queueUpload(i, send);
  };

  const crop = (dx: number, dy: number, zoomFactor: number) => {
    if (slot.gen !== gen) return;
    run++; // cancel ongoing rendering/playback
    clearTimeout(slot.timer);
    const scale = paint();
    o.zoom = clamp((Number(o.zoom) || 1) * zoomFactor, 1, 8);
    o.cx = Number(o.cx) - dx / (scale * video.videoWidth);
    o.cy = Number(o.cy) - dy / (scale * video.videoHeight);
    paint();
    setStatus(slot, ui('cropChanged'));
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

/** Read a GIF, center-crop each frame to 128x128, play it in the app and hand it to the device. */
async function startGif(slot: Slot, gen: number): Promise<void> {
  const file = config.screens[slot.index].options.file;
  if (!file) {
    setStatus(slot, ui('noGif'));
    return;
  }
  setStatus(slot, ui('readingGif'));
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

  const note = total > count ? ui('shortenedFrom', total, count) : '';
  if (!config.live || !config.deviceIp) {
    setStatus(slot, ui('previewFrames', count, note));
    return;
  }
  queueUpload(slot.index, async () => {
    if (slot.gen !== gen) return;
    setStatus(slot, ui('sendingAnimation'));
    const res = await api.playAnimation(slot.index, images.map((d) => new Uint8Array(d.data.buffer)), delays)
      .catch((e: Error) => ({ ok: false, error: e.message }));
    if (slot.gen !== gen) return;
    if (res.ok) setStatus(slot, ui('animationSent', count, Math.round(res.bytes / 1024), note));
    else setStatus(slot, ui('sendFailed', res.error), true);
  });
}

// A Windows graphics reset can leave an existing canvas permanently blank.
// A new element also gets a fresh backing store when the old context never recovers.
function replaceCanvas(slot: Slot): void {
  const canvas = slot.canvas.cloneNode(false) as HTMLCanvasElement;
  const g = canvas.getContext('2d', { willReadFrequently: true });
  if (!g) return;
  slot.canvas.replaceWith(canvas);
  slot.canvas = canvas;
  slot.g = g;
  watchCanvas(canvas, slot.index);
}

let graphicsTimer = 0;
function recoverGraphics(): void {
  // A single reset may raise events on several canvases and the GPU process.
  clearTimeout(graphicsTimer);
  graphicsTimer = window.setTimeout(() => {
    for (const slot of slots) replaceCanvas(slot);
    for (const slot of slots) startSlot(slot);
  }, 1000);
}

function watchCanvas(canvas: HTMLCanvasElement, i: number): void {
  canvas.addEventListener('contextlost', recoverGraphics, { once: true });
  // Crop: dragging pans, mouse wheel zooms (only if the widget provides slot.crop)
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
}

function buildScreens(): void {
  const host = $('screens');
  for (let i = 0; i < config.screens.length; i++) {
    const el = document.createElement('section');
    el.className = 'screen';
    el.innerHTML = `<h3>Screen ${i + 1}</h3><canvas width="${SIZE}" height="${SIZE}"></canvas><select></select><div class="opts"></div><div class="status"></div>`
      + `<label class="idle" data-i18n-title="idleTitle" title="${ui('idleTitle')}"><span data-i18n="idleLabel">${ui('idleLabel')}</span>`
      + `<select><option value="live" data-i18n="idleLive" data-i18n-title="idleLiveTitle" title="${ui('idleLiveTitle')}">${ui('idleLive')}</option><option value="last" data-i18n="idleLast">${ui('idleLast')}</option><option value="off" data-i18n="idleOff">${ui('idleOff')}</option></select></label>`;
    host.append(el);
    const canvas = el.querySelector('canvas')!;
    watchCanvas(canvas, i);
    const slot: Slot = {
      index: i,
      canvas,
      g: canvas.getContext('2d', { willReadFrequently: true })!,
      select: el.querySelector('select')!,
      optsEl: el.querySelector('.opts')!,
      statusEl: el.querySelector('.status')!,
      idleSelect: el.querySelector<HTMLSelectElement>('.idle select')!,
      mod: null, state: {}, gen: 0, timer: 0, sentHash: -1, pending: null, lastSendAt: 0, gapTimer: 0,
    };
    slot.select.addEventListener('change', () => {
      const before = config.screens[i];
      // Dissolve a two-screen video when either half gets something else
      if (before.widget === PART_ID && config.screens[i - 1]?.widget === VIDEO_ID) {
        config.screens[i - 1].options.wide = false;
        setTimeout(() => startSlot(slots[i - 1]));
      }
      if (before.widget === VIDEO_ID && config.screens[i + 1]?.widget === PART_ID) {
        config.screens[i + 1] = { widget: null, font: config.screens[i + 1].font, options: {} };
        setTimeout(() => { fillSelect(slots[i + 1]); startSlot(slots[i + 1]); });
      }
      config.screens[i] = { widget: slot.select.value || null, font: config.screens[i].font, options: {} };
      // A new widget gets the station's default again (live if it can), unless the screen is left alone
      if (config.station?.idle?.[i] && config.station.idle[i] !== 'off') config.station.idle[i] = null;
      persist();
      startSlot(slot);
    });
    slot.idleSelect.addEventListener('change', () => {
      const st = config.station ?? (config.station = { enabled: true, address: '', idle: [] });
      while (st.idle.length < config.screens.length) st.idle.push(null);
      st.idle[i] = slot.idleSelect.value as IdleContent;
      persist();
    });
    slots.push(slot);
  }
}

interface FirmwareNotice { installed: string; bundled: string; usb: boolean }
let firmwareNotice: FirmwareNotice | null = null;
let deferredFirmware = '';

function showFirmwareNotice(): void {
  const notice = firmwareNotice;
  const banner = $('stationNotice');
  banner.hidden = !notice || !stationOn() || !config.station?.address || notice.bundled === deferredFirmware;
  if (!notice || banner.hidden) return;
  $('firmwareVersions').textContent = ui('firmwareVersions', notice.installed, notice.bundled);
  $('firmwareAction').textContent = ui(notice.usb ? 'firmwareUsb' : 'stationUpdate');
}

function setupStation(): void {
  const use = $<HTMLInputElement>('useStation');
  const address = $<HTMLInputElement>('stationAddress');
  const info = $('stationInfo');
  const showStation = () => {
    const on = stationOn();
    $('station').style.display = on ? 'flex' : 'none';
    const idle = on && !!config.station?.address;
    document.querySelectorAll<HTMLElement>('.idle').forEach((el) => (el.style.display = idle ? 'flex' : 'none'));
    if (!idle) info.textContent = '';
    showFirmwareNotice();
  };
  const station = () => config.station ?? (config.station = { enabled: false, address: '', idle: [] });
  const display = $<HTMLInputElement>('stationDisplay');
  display.value = String(config.station?.display ?? 100);
  display.addEventListener('change', () => {
    station().display = Number(display.value);
    persist();
  });
  use.checked = stationOn();
  address.value = config.station?.address ?? '';
  showStation();
  use.addEventListener('change', () => {
    station().enabled = use.checked;
    persist();
    showStation();
  });
  address.addEventListener('change', () => {
    firmwareNotice = null;
    deferredFirmware = '';
    station().address = address.value.trim();
    persist();
    showStation();
  });
  // The installer set up a station: use it
  (window as any).stationInstalled = (host: string) => {
    station().enabled = true;
    station().address = host;
    use.checked = true;
    address.value = host;
    firmwareNotice = null;
    api.stationStatus(true);
    persist();
    showStation();
  };
  api.on('station', (text: string) => { info.textContent = stationOn() && config.station?.address ? text : ''; });
  api.on('stationNotice', (notice: FirmwareNotice | null) => {
    firmwareNotice = notice;
    showFirmwareNotice();
  });
  $('firmwareLater').addEventListener('click', () => {
    deferredFirmware = firmwareNotice?.bundled ?? '';
    showFirmwareNotice();
  });
  $('firmwareAction').addEventListener('click', () => {
    if (!firmwareNotice) return;
    if (firmwareNotice.usb) $<HTMLDialogElement>('stationDialog').showModal();
    $(firmwareNotice.usb ? 'stationInstall' : 'stationUpdate').click();
  });
  api.on('graphicsReset', recoverGraphics);
  // The station supplied the screens while the app was away (e.g. PC asleep): send everything again
  api.on('stationTakeover', () => { for (const slot of slots) startSlot(slot); });
  api.stationStatus();
}

/** Night window: time spans per weekday, what happens to the screens and the light; applied by the main process and the station. */
function setupNight(): void {
  const night = (): NightConfig => {
    const n = config.night ?? (config.night = { enabled: false, rules: [], screens: 'off', dim: 10, light: true });
    // Older configurations: one span for every day
    if (!Array.isArray(n.rules)) {
      n.rules = n.from && n.to ? [{ days: [0, 1, 2, 3, 4, 5, 6], from: n.from, to: n.to }] : [];
      delete n.from;
      delete n.to;
    }
    if (!n.rules.length) n.rules.push({ days: [0, 1, 2, 3, 4, 5, 6], from: '23:00', to: '07:00' });
    return n;
  };
  const on = $<HTMLInputElement>('nightOn');
  const rules = $('nightRules');
  const screens = $<HTMLSelectElement>('nightScreens');
  const dim = $<HTMLInputElement>('nightDim');
  const lightOff = $<HTMLInputElement>('nightLight');
  const info = $('nightInfo');
  const n = night();
  on.checked = n.enabled;
  screens.value = n.screens;
  dim.value = String(n.dim);
  lightOff.checked = n.light;
  const show = () => {
    $('nightDimLabel').style.display = screens.value === 'dim' ? '' : 'none';
    $('nightDialog').querySelectorAll<HTMLInputElement | HTMLSelectElement | HTMLButtonElement>('.form input, .form select, .form button')
      .forEach((el) => { if (el !== on) el.disabled = !on.checked; });
  };
  // Monday first; days as numbers 0 = Sunday … 6 = Saturday
  const ORDER = [1, 2, 3, 4, 5, 6, 0];
  const draw = () => {
    rules.innerHTML = '';
    const names = ui('nightDays').split(' ');
    night().rules.forEach((r, i) => {
      const row = document.createElement('div');
      row.className = 'rule';
      const days = document.createElement('span');
      days.className = 'days';
      ORDER.forEach((d, k) => {
        const lab = document.createElement('label');
        const box = document.createElement('input');
        box.type = 'checkbox';
        box.checked = r.days.includes(d);
        box.addEventListener('change', () => {
          r.days = ORDER.filter((x) => (x === d ? box.checked : r.days.includes(x)));
          persist();
        });
        const name = document.createElement('span');
        name.textContent = names[k];
        lab.append(box, name);
        days.append(lab);
      });
      const time = (key: 'from' | 'to') => {
        const lab = document.createElement('label');
        const input = document.createElement('input');
        input.type = 'time';
        input.value = r[key];
        input.addEventListener('change', () => {
          if (input.value) r[key] = input.value;
          persist();
        });
        lab.append(`${ui(key === 'from' ? 'nightFrom' : 'nightTo')} `, input);
        return lab;
      };
      const remove = document.createElement('button');
      remove.textContent = '×';
      remove.title = ui('nightRemove');
      remove.addEventListener('click', () => {
        night().rules.splice(i, 1);
        persist();
        draw();
      });
      row.append(days, time('from'), time('to'), remove);
      rules.append(row);
    });
    show();
  };
  draw();
  $('nightAdd').addEventListener('click', () => {
    night().rules.push({ days: [6, 0], from: '00:00', to: '08:00' });
    persist();
    draw();
  });
  const save = () => {
    Object.assign(night(), { enabled: on.checked, screens: screens.value as 'off' | 'dim', dim: Number(dim.value), light: lightOff.checked });
    show();
    persist();
  };
  for (const el of [on, screens, dim, lightOff]) el.addEventListener('change', save);
  (window as any).redrawNight = draw;   // texts of the weekdays after a language change
  const status = (s: { active: boolean; until: string }) => { info.textContent = s.active ? ui('nightActive', s.until) : ''; };
  api.on('night', status);
  api.nightStatus().then(status);
  // Night mode is over: send everything again (the screens were off)
  api.on('resendAll', () => { for (const slot of slots) startSlot(slot); });
}

/** Settings windows (light, night, station): opened from the header, closed with their button or Esc. */
function setupDialogs(): void {
  const reboot = $<HTMLButtonElement>('rebootGate');
  const panel = $<HTMLDialogElement>('rebootDialog');
  const status = $('rebootStatus');
  const close = $<HTMLButtonElement>('rebootClose');
  const progress = $('rebootProgress');
  panel.addEventListener('cancel', e => { if (uploadsPaused) e.preventDefault(); });
  function beginRestart(automatic: boolean) {
    $('rebootHeading').textContent = ui(automatic ? 'autoRestartHeading' : 'rebootTitle');
    uploadsPaused = reboot.disabled = close.disabled = true;
    progress.hidden = false;
  }
  api.on('rebootStage', (stage: string) => {
    if (stage === 'automatic') beginRestart(true);
    if (!uploadsPaused) return;
    status.textContent = ui(stage === 'queued' || stage === 'automatic' ? 'rebootQueued' : stage === 'sending' ? 'rebootSending'
      : stage === 'settling' ? 'rebootSettling' : 'rebootWaiting');
    if (!panel.open) panel.showModal();
  });
  function finishRestart({ result, error }: { result?: string; error?: string }) {
    try {
      if (error) {
        status.textContent = ui('rebootFailed', error);
        return;
      }
      if (result === 'cancel') {
        panel.close();
        return;
      }
      if (result === 'offline') {
        status.textContent = ui('rebootOffline');
      } else {
        status.textContent = ui(result === 'accepted' ? 'rebootAccepted' : 'rebootReachable');
        if (config.live) {
          waitingUploads.clear();
          for (const slot of slots) startSlot(slot);
          status.textContent += ' ' + ui('rebootResend');
        }
      }
    } finally {
      uploadsPaused = reboot.disabled = close.disabled = false;
      progress.hidden = true;
      if (!uploading && waitingUploads.size) void drainUploads();
      if (panel.open) close.focus();
    }
  }
  api.on('autoRestartDone', finishRestart);
  reboot.addEventListener('click', async () => {
    if (!config.deviceIp) {
      $('deviceInfo').textContent = ui('rebootNoIp');
      return;
    }
    beginRestart(false);
    await api.rebootGate().then(
      (result: string) => finishRestart({ result }),
      (e: Error) => finishRestart({ error: e.message }),
    );
  });
  const youtubeDialog = $<HTMLDialogElement>('youtubeDialog');
  const input = $<HTMLInputElement>('youtubeKey');
  youtubeDialog.addEventListener('close', () => { input.value = ''; });
  $('youtubeHelp').addEventListener('click', () => api.youtubeHelp());
  const saveKey = async (remove: boolean) => {
    const key = remove ? '' : input.value.trim();
    if ((!remove && !key) || !await api.youtubeKey(key).catch(() => false)) {
      $('youtubeError').textContent = ui('youtubeInvalid');
      return;
    }
    youtubeDialog.close();
    for (const slot of slots) if (config.screens[slot.index].widget === 'youtube') startSlot(slot);
    scheduleTemplates();
  };
  $('youtubeSave').addEventListener('click', () => saveKey(false));
  $('youtubeRemove').addEventListener('click', () => saveKey(true));
  document.querySelectorAll<HTMLButtonElement>('[data-open]').forEach((b) =>
    b.addEventListener('click', () => $<HTMLDialogElement>(b.dataset.open!).showModal()));
  document.querySelectorAll<HTMLButtonElement>('dialog.settings .close').forEach((b) =>
    b.addEventListener('click', () => b.closest('dialog')!.close()));
}

function showAgents(): void {
  for (const [name, status] of [['Claude', claude], ['Codex', codex]] as const) {
    const dot = $(name.toLowerCase() + 'Dot');
    const line = $(name.toLowerCase() + 'Line');
    const visible = status.updatedAt || (name === 'Claude' && !codex.updatedAt);
    dot.style.display = line.style.display = visible ? '' : 'none';
    dot.className = 'dot ' + status.state;
    const parts = [status.project, status.step, status.activity].filter(Boolean);
    line.title = line.textContent = status.updatedAt ? name + ': ' + (parts.join(' · ') || status.state) : ui('agentNone');
  }
}

const MOODS: [string, UiKey][] = [
  ['thinking', 'moodThinking'], ['reading', 'moodReading'], ['coding', 'moodCoding'], ['waiting', 'moodWaiting'], ['done', 'moodDone'],
];

/** Light bar: values from the config (from the device the first time); every change goes to the main process via persist(). */
async function setupLight(): Promise<void> {
  const info = $('lightInfo');
  api.on('light', (text: string) => { info.textContent = text; });
  const controls = $('light').querySelectorAll<HTMLInputElement>('input, select');
  // Until the device has been reached once (e.g. on first start without an IP address), keep trying every 5 s
  let res = await api.lightInit();
  while (!res.light) {
    info.textContent = res.status || '';
    controls.forEach((el) => (el.disabled = true));
    await new Promise((r) => setTimeout(r, 5000));
    res = await api.lightInit();
  }
  controls.forEach((el) => (el.disabled = false));
  info.textContent = res.status || '';
  config.light = res.light;
  const l = config.light!;
  const on = $<HTMLInputElement>('lightOn');
  const color = $<HTMLInputElement>('lightColor');
  const bright = $<HTMLInputElement>('lightBrightness');
  const effect = $<HTMLSelectElement>('lightEffect');
  const cycle = $<HTMLInputElement>('lightCycle');
  const follow = $<HTMLSelectElement>('lightAgent');
  const moods = $('lightMoods');
  for (let i = 0; i < 12; i++) effect.add(new Option(String(i), String(i)));
  on.checked = l.on;
  color.value = l.color;
  bright.value = String(l.brightness);
  effect.value = String(l.effect);
  cycle.checked = l.colorCycle;
  follow.value = l.followClaude ? l.agent ?? 'Claude' : '';
  for (const [key, label] of MOODS) {
    const lab = document.createElement('label');
    const input = document.createElement('input');
    input.type = 'color';
    input.value = l.colors[key];
    input.addEventListener('input', () => { l.colors[key] = input.value; persist(); });
    const text = document.createElement('span');
    text.dataset.i18n = label;
    text.textContent = ui(label);
    lab.append(text, input);
    moods.append(lab);
  }
  const showMoods = () => { moods.style.display = l.followClaude ? 'grid' : 'none'; };
  showMoods();
  on.addEventListener('change', () => { l.on = on.checked; persist(); });
  color.addEventListener('input', () => { l.color = color.value; persist(); });
  bright.addEventListener('change', () => { l.brightness = Number(bright.value); persist(); });
  effect.addEventListener('change', () => { l.effect = Number(effect.value); persist(); });
  cycle.addEventListener('change', () => { l.colorCycle = cycle.checked; persist(); });
  follow.addEventListener('change', () => {
    l.followClaude = !!follow.value;
    l.agent = follow.value === 'Codex' ? 'Codex' : 'Claude';
    showMoods();
    persist();
  });
}

async function init(): Promise<void> {
  const state = await api.getState();
  config = state.config;
  uiLang = lang();
  applyStaticTexts();
  claude = state.claude;
  codex = state.codex;
  fonts = state.fonts;
  await loadModules(state.widgets);
  buildScreens();
  for (const slot of slots) { fillSelect(slot); startSlot(slot); }
  showAgents();

  const ip = $<HTMLInputElement>('ip');
  const brightness = $<HTMLInputElement>('brightness');
  const live = $<HTMLInputElement>('live');
  const language = $<HTMLSelectElement>('language');
  language.value = lang();
  language.addEventListener('change', () => {
    config.language = language.value === 'de' ? 'de' : 'en';
    uiLang = lang();
    persist();
    applyStaticTexts();
    showFirmwareNotice();
    (window as any).redrawNight?.();
    showAgents();
    for (const slot of slots) { fillSelect(slot); startSlot(slot); }
  });
  const info = $('deviceInfo');
  ip.value = config.deviceIp;
  brightness.value = String(config.brightness);
  live.checked = config.live;
  const autoRestart = $<HTMLInputElement>('autoRestart');
  autoRestart.checked = config.autoRestart !== false;
  autoRestart.addEventListener('change', () => { config.autoRestart = autoRestart.checked; persist(); });

  const resend = () => {
    waitingUploads.clear();
    for (const s of slots) { s.sentHash = -1; }
  };
  ip.addEventListener('change', () => { config.deviceIp = ip.value.trim(); persist(); resend(); });
  live.addEventListener('change', () => { config.live = live.checked; persist(); resend(); });
  brightness.addEventListener('change', async () => {
    config.brightness = Number(brightness.value);
    persist();
    const res = await api.setBrightness(config.brightness);
    info.textContent = res.ok ? ui('brightnessSet', config.brightness) : ui('brightnessError', res.error);
  });
  const useDevice = (address: string) => {
    ip.value = config.deviceIp = address;
    persist();
    resend();
  };
  /** Searches the local network and Divoom's service; with several devices a dropdown picks one. */
  const search = async () => {
    const button = $<HTMLButtonElement>('discover');
    button.disabled = true;
    info.textContent = ui('searching');
    try {
      const devices: { DeviceName: string; DevicePrivateIP: string }[] = await api.discover();
      info.textContent = '';
      if (!devices.length) {
        info.textContent = ui('noDeviceFound');
      } else if (devices.length === 1) {
        useDevice(devices[0].DevicePrivateIP);
        info.textContent = ui('deviceFound', devices[0].DeviceName);
      } else {
        // Keep the current device if it was found, otherwise take the first one
        const current = devices.find((d) => d.DevicePrivateIP === config.deviceIp) ?? devices[0];
        useDevice(current.DevicePrivateIP);
        const pick = document.createElement('select');
        for (const d of devices) pick.add(new Option(`${d.DeviceName} (${d.DevicePrivateIP})`, d.DevicePrivateIP));
        pick.value = current.DevicePrivateIP;
        pick.addEventListener('change', () => useDevice(pick.value));
        info.append(ui('devicesFound', devices.length), ' ', pick);
      }
    } catch (e: any) {
      info.textContent = ui('searchFailed', e.message ?? e);
    } finally {
      button.disabled = false;
    }
  };
  $('discover').addEventListener('click', search);
  // First start: look for the device right away
  if (!config.deviceIp) search();
  $('openWidgets').addEventListener('click', () => api.openWidgets());
  // Resend everything, e.g. after the display was switched on the device itself
  $('syncAll').addEventListener('click', () => {
    for (const slot of slots) startSlot(slot);
  });

  api.on('fonts', (list: string[]) => { fonts = list; for (const slot of slots) buildOptions(slot); });
  api.on('claude', (s: any) => { claude = s; showAgents(); });
  api.on('codex', (s: any) => { codex = s; showAgents(); });
  // A widget file was saved: only restart the screens showing a changed widget. Restarting all of them would
  // send every animation to the device again at once, which can make it hang.
  api.on('widgets', async (list: { id: string; source: string }[]) => {
    const changed = await loadModules(list);
    for (const slot of slots) {
      fillSelect(slot);
      const id = config.screens[slot.index].widget;
      if (id && changed.has(id)) startSlot(slot);
      else if (id && modules.has(id)) slot.mod = modules.get(id)!; // same source, keeps running
    }
  });

  setupDialogs();
  setupLight();
  setupNight();
  setupStation();
  scheduleTemplates();
  // Widgets whose data was still loading get their building blocks as soon as it is there;
  // all others are refreshed every 10 minutes (only changed files are uploaded)
  let ticks = 0;
  setInterval(() => {
    if (templateMissing.size || ++ticks % 20 === 0) scheduleTemplates();
  }, 30000);

  const pollSys = async () => { sys = await api.sysInfo(); };
  pollSys();
  setInterval(pollSys, 5000);
}

init();
