// Connection to the optional ESP32 station (firmware in station/), which supplies the Times Gate while the PC is off.
//
// While the app runs it reports to the station every 15 s (/hello); the station then stays quiet and the app talks
// to the Times Gate itself (PC mode). Without a report for 60 s, or after /bye when the app quits, the station takes
// over (idle mode) and shows what was uploaded for each screen:
//   live - building blocks of the widget (.tgt, built in the window); the station draws it itself, e.g. the clock
//   last - the last image or animation the app sent to the screen
//   off  - nothing, the screen is left alone
// When the app reports back, the station first finishes its current command; only then does the app send again.
import crypto from 'node:crypto';

export type IdleContent = 'live' | 'last' | 'off';

export interface StationConfig {
  /** Brightness of the station's own display (T-Display), 0–100. */
  display?: number;
  /** The station is used at all (opt-in; older configurations: used when an address is set). */
  enabled?: boolean;
  /** Host name or IP address of the station, e.g. timesgate.local; empty = no station. */
  address: string;
  /** Per screen: what the station shows in idle mode; empty = live if the widget supports it, otherwise last. */
  idle: (IdleContent | null)[];
}

const LCD_COUNT = 5;
const BEAT_MS = 15000;
/** The station takes over after this many seconds without a report. */
const TTL_S = 60;
// A station GIF may still need its command reply (25 s), GET (30 s) and playback delay.
const HANDOVER_MS = 65000;
/** Upload a changed screen at most this often (most widgets change every minute). */
const UPLOAD_EVERY_MS = 10 * 60 * 1000;
/** The station sends JPEGs up to 48 KB; larger GIFs take too long to upload. */
const MAX_JPEG = 48 * 1024;
const MAX_GIF = 2 * 1024 * 1024;

interface Upload {
  name: string;
  data: Buffer;
}
interface Snapshot extends Upload {
  changed: boolean;
  uploadedAt: number;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export class Station {
  private contacted = false;
  private lastHello = 0;
  private lastAttempt = 0;
  private heartbeat?: Promise<void>;
  private busy = false;
  private first?: Promise<void>;
  private timer?: NodeJS.Timeout;
  private snapshots = new Map<number, Snapshot>();
  private templates = new Map<number, Upload>();
  /** File assigned to each screen on the station; unknown until /status was read. */
  private assigned?: string[];
  private uploading = false;
  private lastBase = '';
  private pairedId = '';
  get youtubeDevice(): string { return this.base() === this.lastBase ? this.pairedId : ''; }
  private firmware?: { board: string; version: string; storage?: number };
  private state: { key: 'stationPc' | 'stationUnreachable' | 'stationUploading' | ''; arg?: string | number } = { key: '' };

  constructor(
    private config: () => { station?: StationConfig; deviceIp: string; picId: number },
    private onTakeover: () => void,
    private onStatus: (key: string, arg?: string | number) => void,
    /** Night mode, ambient light, time zone, brightness: the station acts like the app while the PC is off. */
    private settings: () => object,
    private onStationPicture: (id: number) => void,
    private onFirmware: (board: string, version: string, storage?: number) => void = () => {},
  ) {}

  /** Sends the settings when the station has a different version (changed in the app, or a new station). */
  private async syncSettings(base: string, version: string): Promise<void> {
    const body = this.settings();
    const v = crypto.createHash('sha1').update(JSON.stringify(body)).digest('hex').slice(0, 8);
    this.stationCfg = version;
    if (version === v) return;
    const res = await fetch(`${base}/settings`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ v, ...body }), signal: AbortSignal.timeout(6000),
    });
    const j: any = await res.json();
    if (j.v === v) {
      this.stationCfg = v;
      console.log(`[station] settings sent (${v})`);
    }
  }

  /** Settings version the station reported last (undefined = not known yet). */
  private stationCfg?: string;

  /** Settings changed in the app: send them now instead of with the next heartbeat (e.g. display brightness). */
  pushSettings(): void {
    const base = this.base();
    if (!base || this.stationCfg === undefined || this.uploading) return;
    this.syncSettings(base, this.stationCfg).catch(() => undefined);   // otherwise the next heartbeat sends them
  }

  private base(): string {
    const st = this.config().station;
    if (!st || st.enabled === false) return '';
    const a = (st.address ?? '').trim().replace(/\/+$/, '');
    if (!a) return '';
    return /^https?:\/\//.test(a) ? a : `http://${a}`;
  }

  async withFirmwareUpload(run: (base: string) => Promise<string>): Promise<string> {
    const base = this.base();
    if (!base || this.uploading || this.busy) return 'busy';
    this.uploading = true;
    try {
      const result = await run(base);
      if (result === 'updated' || result === 'current' || result === 'reboot') this.refreshFirmware();
      return result;
    } finally {
      this.uploading = false;
      this.first = this.beat();
    }
  }

  private idle(lcd: number): IdleContent {
    const v = this.config().station?.idle?.[lcd];
    if (v === 'live' || v === 'last' || v === 'off') return v;
    return this.templates.has(lcd) ? 'live' : 'last';
  }

  private setState(key: Station['state']['key'], arg?: string | number): void {
    if (this.state.key === key && this.state.arg === arg) return;
    this.state = { key, arg };
    this.onStatus(key, arg);
  }

  /** Repeat the last status (e.g. after the language changed). */
  relabel(): void {
    this.onStatus(this.state.key, this.state.arg);
    if (this.firmware) this.onFirmware(this.firmware.board, this.firmware.version, this.firmware.storage);
  }

  refreshFirmware(): void {
    this.pairedId = '';
    this.firmware = undefined;
    this.onFirmware('', '');
  }

  start(): void {
    this.lastBase = this.base();
    this.first = this.beat();
    this.timer = setInterval(() => {
      void this.beat().then(() => this.uploadDue(false));
    }, BEAT_MS);
  }

  /** The configuration was saved: react to a new address or changed idle settings. */
  async update(): Promise<void> {
    const base = this.base();
    if (base !== this.lastBase) {
      this.refreshFirmware();
      const old = this.lastBase;
      this.lastBase = base;
      await this.heartbeat;
      while (this.uploading) await sleep(200);
      // The old station must not take over while the app keeps running: it no longer shows anything
      if (old) await this.release(old);
      this.contacted = false;
      this.lastHello = 0;
      this.busy = false;
      this.assigned = undefined;
      this.first = this.beat();
      await this.first;
    }
    this.uploadDue(false);
  }

  private async release(base: string): Promise<void> {
    let ok = 0;
    for (let lcd = 0; lcd < LCD_COUNT; lcd++) {
      for (let attempt = 0; attempt < 4; attempt++) {
        try {
          await this.get(base, `/assign?lcd=${lcd}&f=`, 8000);
          ok++;
          break;
        } catch {
          await sleep(1000);
        }
      }
    }
    console.log(`[station] released (${ok}/${LCD_COUNT} screens): the station leaves them alone`);
  }

  private async get(base: string, pathAndQuery: string, timeoutMs: number): Promise<any> {
    const res = await fetch(base + pathAndQuery, { signal: AbortSignal.timeout(timeoutMs) });
    return res.json();
  }

  private beat(): Promise<void> {
    if (!this.heartbeat) {
      this.heartbeat = this.sendHello().finally(() => { this.heartbeat = undefined; });
    }
    return this.heartbeat;
  }

  private async sendHello(): Promise<void> {
    const base = this.base();
    if (!base) {
      this.setState('');
      return;
    }
    // The station's web server handles one request at a time; the running upload keeps it in PC mode anyway
    if (this.uploading) return;
    try {
      const { deviceIp, picId } = this.config();
      this.lastAttempt = Date.now();
      const q = new URLSearchParams({ ttl: String(TTL_S), pic: String(picId) });
      if (deviceIp) q.set('gate', deviceIp);
      const j = await this.get(base, `/hello?${q}`, 8000);
      if (base !== this.base()) return;
      if (j.mode !== 'pc') throw new Error('Station did not confirm PC mode');
      // The first /hello response after sleep may be lost even if the ESP32
      // received it. In that case the next response already says "pc".
      const expired = Date.now() - this.lastHello >= TTL_S * 1000;
      const tookOver = this.contacted && (j.was === 'idle' || expired);
      if ((j.was === 'idle' || expired) && Number.isInteger(j.pic) && j.pic >= 0 && j.pic < 0xffffffff) this.onStationPicture(j.pic);
      this.contacted = true;
      this.lastHello = Date.now();
      this.busy = !!j.busy;
      if (tookOver) {
        // Settings and file sync can fail independently of a successful handover.
        this.ready().then(() => this.onTakeover()).catch(e => console.warn('[station] handover:', e.message));
      }
      if (j.cfg !== undefined) await this.syncSettings(base, String(j.cfg));
      if (!this.assigned || !this.firmware || tookOver) {
        const s = await this.get(base, '/status', 8000);
        if (base !== this.base()) return;
        this.assigned = (s.slots ?? []).map((x: any) => String(x.f ?? ''));
        this.pairedId = /^[a-f0-9]{12}$/.test(s.youtubeId) ? s.youtubeId : '';
        this.firmware = { board: s.board ?? '', version: s.fw ?? '', storage: s.total };
        this.onFirmware(this.firmware.board, this.firmware.version, this.firmware.storage);
      }
      if (!this.uploading) this.setState('stationPc');
    } catch {
      // A missed heartbeat while the single-threaded server streams a GIF is not a release.
      if (Date.now() - this.lastHello >= HANDOVER_MS) this.busy = false;
      this.setState('stationUnreachable');
    }
  }

  /** Before every command to the Times Gate: wait until the station has finished what it is sending. */
  async ready(): Promise<void> {
    if (!this.base()) return;
    await this.first;
    if (this.contacted && Date.now() - this.lastHello >= TTL_S * 1000) {
      // Share a pending reconnect, but don't stall every frame if the station is offline.
      if (this.heartbeat || Date.now() - this.lastAttempt >= BEAT_MS) await this.beat();
    }
    const until = Date.now() + HANDOVER_MS;
    while (this.busy && this.base()) {
      if (Date.now() >= until) throw new Error('Station still busy');
      await sleep(1000);
      await this.beat();
    }
  }

  /** The app sent something to a screen: keep it for the station's idle mode. */
  remember(lcd: number, ext: 'jpg' | 'gif', data: Buffer): void {
    if (data.length > (ext === 'jpg' ? MAX_JPEG : MAX_GIF)) {
      this.snapshots.delete(lcd);
      return;
    }
    const old = this.snapshots.get(lcd);
    if (old && old.data.equals(data)) return;
    this.snapshots.set(lcd, { name: `pc${lcd + 1}.${ext}`, data, changed: true, uploadedAt: old?.uploadedAt ?? 0 });
    // The first content of a screen goes up right away, later changes at most every 10 minutes
    if (!old?.uploadedAt) this.uploadDue(false);
  }

  /** Building blocks of a live widget from the window (null = the screen isn't shown live). */
  setTemplate(lcd: number, data: Buffer | null): void {
    if (!data) {
      this.templates.delete(lcd);
      return;
    }
    const hash = crypto.createHash('sha1').update(data).digest('hex').slice(0, 8);
    this.templates.set(lcd, { name: `t${lcd + 1}-${hash}.tgt`, data });
    this.uploadDue(false);
  }

  private async upload(base: string, lcd: number, u: Upload): Promise<void> {
    this.setState('stationUploading', lcd + 1);
    const form = new FormData();
    form.append('file', new Blob([new Uint8Array(u.data)]), u.name);
    const t = Date.now();
    const res = await fetch(`${base}/upload?lcd=${lcd}`, { method: 'POST', body: form, signal: AbortSignal.timeout(90000) });
    const j: any = await res.json();
    if (j.error) throw new Error(j.error);
    this.assigned![lcd] = u.name;
    console.log(`[station] screen ${lcd + 1}: ${u.name} uploaded (${Math.round(u.data.length / 1024)} kB, ${Date.now() - t} ms)`);
  }

  /** Bring the station up to date (force: also changed last images that were uploaded recently, e.g. when quitting). */
  private async uploadDue(force: boolean): Promise<void> {
    const base = this.base();
    if (!base || this.uploading || this.heartbeat || this.busy || !this.contacted || !this.assigned) return;
    this.uploading = true;
    try {
      for (let lcd = 0; lcd < LCD_COUNT; lcd++) {
        if (this.base() !== base) break; // switched off or another station meanwhile
        const mode = this.idle(lcd);
        if (mode === 'off') {
          if (this.assigned[lcd]) {
            await this.get(base, `/assign?lcd=${lcd}&f=`, 4000);
            this.assigned[lcd] = '';
          }
        } else if (mode === 'live') {
          const t = this.templates.get(lcd);
          if (t && this.assigned[lcd] !== t.name) await this.upload(base, lcd, t);
        } else {
          const s = this.snapshots.get(lcd);
          if (!s) continue;
          const switched = this.assigned[lcd] !== s.name;
          if (!switched && (!s.changed || (!force && Date.now() - s.uploadedAt < UPLOAD_EVERY_MS))) continue;
          const data = s.data;
          await this.upload(base, lcd, s);
          // A moving widget may have replaced the snapshot during the upload.
          // Preserve the cooldown even when a newer frame is already waiting.
          const current = this.snapshots.get(lcd);
          if (current?.name === s.name) {
            current.uploadedAt = Date.now();
            if (current.data === data) current.changed = false;
          }
        }
      }
      this.setState('stationPc');
    } catch (e: any) {
      console.error(`[station] upload failed: ${e.message ?? e}`);
      this.setState('stationUnreachable');
    } finally {
      this.uploading = false;
    }
  }

  /** The app quits: upload what changed, then hand over to the station right away. */
  async finish(): Promise<void> {
    clearInterval(this.timer);
    const base = this.base();
    if (!base) return;
    await this.heartbeat;
    while (this.uploading) await sleep(200);
    await Promise.race([this.uploadDue(true), sleep(20000)]);
    await this.get(base, '/bye', 3000).catch(() => undefined);
  }
}
