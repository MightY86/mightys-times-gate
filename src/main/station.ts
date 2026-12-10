// Connection to the optional ESP32 station (firmware in station/), which supplies the Times Gate while the PC is off.
//
// While the app runs it reports to the station every 15 s (/hello); the station then stays quiet and the app talks
// to the Times Gate itself (PC mode). Without a report for 60 s, or after /bye when the app quits, the station takes
// over (idle mode) and shows what was uploaded to it: for now the last content the app sent to each screen.
// When the app reports back, the station first finishes its current command; only then does the app send again.

export type IdleContent = 'last' | 'off';

export interface StationConfig {
  /** Host name or IP address of the station, e.g. timesgate.local; empty = no station. */
  address: string;
  /** Per screen: what the station shows in idle mode. */
  idle: IdleContent[];
}

const BEAT_MS = 15000;
/** The station takes over after this many seconds without a report. */
const TTL_S = 60;
/** Upload a changed screen at most this often (the clock changes every minute). */
const UPLOAD_EVERY_MS = 10 * 60 * 1000;
/** The station sends JPEGs up to 48 KB; larger GIFs take too long to upload. */
const MAX_JPEG = 48 * 1024;
const MAX_GIF = 2 * 1024 * 1024;

interface Snapshot {
  ext: 'jpg' | 'gif';
  data: Buffer;
  changed: boolean;
  uploadedAt: number;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export class Station {
  private contacted = false;
  private busy = false;
  private first?: Promise<void>;
  private timer?: NodeJS.Timeout;
  private snapshots = new Map<number, Snapshot>();
  private uploading = false;
  private lastIdle: IdleContent[] = [];
  private lastBase = '';
  private state: { key: 'stationPc' | 'stationUnreachable' | 'stationUploading' | ''; arg?: string | number } = { key: '' };

  constructor(
    private config: () => { station?: StationConfig; deviceIp: string },
    private onTakeover: () => void,
    private onStatus: (key: string, arg?: string | number) => void,
  ) {}

  private base(): string {
    const a = (this.config().station?.address ?? '').trim().replace(/\/+$/, '');
    if (!a) return '';
    return /^https?:\/\//.test(a) ? a : `http://${a}`;
  }

  private idle(lcd: number): IdleContent {
    return this.config().station?.idle?.[lcd] ?? 'last';
  }

  private setState(key: Station['state']['key'], arg?: string | number): void {
    if (this.state.key === key && this.state.arg === arg) return;
    this.state = { key, arg };
    this.onStatus(key, arg);
  }

  /** Repeat the last status (e.g. after the language changed). */
  relabel(): void {
    this.onStatus(this.state.key, this.state.arg);
  }

  start(): void {
    this.lastBase = this.base();
    this.lastIdle = [...(this.config().station?.idle ?? [])];
    this.first = this.beat();
    this.timer = setInterval(() => {
      this.beat();
      this.uploadDue(false);
    }, BEAT_MS);
  }

  /** The configuration was saved: react to a new address or changed idle settings. */
  async update(): Promise<void> {
    const base = this.base();
    if (base !== this.lastBase) {
      if (this.lastBase) this.get(this.lastBase, '/bye', 2000).catch(() => undefined);
      this.lastBase = base;
      this.contacted = false;
      this.busy = false;
      for (const s of this.snapshots.values()) s.changed = true;
      this.first = this.beat();
      await this.first;
    }
    const idle = this.config().station?.idle ?? [];
    for (let lcd = 0; lcd < 5; lcd++) {
      const now = idle[lcd] ?? 'last';
      if (now === (this.lastIdle[lcd] ?? 'last')) continue;
      if (now === 'off') this.get(this.base(), `/assign?lcd=${lcd}&f=`, 4000).catch(() => undefined);
      else {
        const s = this.snapshots.get(lcd);
        if (s) { s.changed = true; s.uploadedAt = 0; }
      }
    }
    this.lastIdle = [...idle];
    this.uploadDue(false);
  }

  private async get(base: string, pathAndQuery: string, timeoutMs: number): Promise<any> {
    const res = await fetch(base + pathAndQuery, { signal: AbortSignal.timeout(timeoutMs) });
    return res.json();
  }

  private async beat(): Promise<void> {
    const base = this.base();
    if (!base) {
      this.setState('');
      return;
    }
    // The station's web server handles one request at a time; the running upload keeps it in PC mode anyway
    if (this.uploading) return;
    try {
      const q = new URLSearchParams({ ttl: String(TTL_S) });
      const gate = this.config().deviceIp;
      if (gate) q.set('gate', gate);
      const j = await this.get(base, `/hello?${q}`, 4000);
      const tookOver = j.was === 'idle' && this.contacted;
      this.contacted = true;
      this.busy = !!j.busy;
      if (!this.uploading) this.setState('stationPc');
      if (tookOver) {
        // The station supplied the screens in the meantime (PC was asleep or offline): send everything again
        console.log('[station] back from idle mode, sending all screens again');
        this.ready().then(() => this.onTakeover());
      }
    } catch {
      this.busy = false;
      this.setState('stationUnreachable');
    }
  }

  /** Before every command to the Times Gate: wait until the station has finished what it is sending. */
  async ready(): Promise<void> {
    if (!this.base()) return;
    await this.first;
    const until = Date.now() + 30000;
    while (this.busy && Date.now() < until) {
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
    if (old && old.ext === ext && old.data.equals(data)) return;
    this.snapshots.set(lcd, { ext, data, changed: true, uploadedAt: old?.uploadedAt ?? 0 });
    // The first content of a screen goes up right away, later changes at most every 10 minutes
    if (!old?.uploadedAt) this.uploadDue(false);
  }

  /** Upload changed screens (force: regardless of when they were last uploaded, e.g. when quitting). */
  private async uploadDue(force: boolean): Promise<void> {
    const base = this.base();
    if (!base || this.uploading || !this.contacted) return;
    this.uploading = true;
    try {
      for (const [lcd, s] of [...this.snapshots].sort((a, b) => a[0] - b[0])) {
        if (!s.changed || this.idle(lcd) !== 'last') continue;
        if (!force && Date.now() - s.uploadedAt < UPLOAD_EVERY_MS) continue;
        this.setState('stationUploading', lcd + 1);
        const data = s.data;
        const form = new FormData();
        form.append('file', new Blob([new Uint8Array(data)]), `pc${lcd + 1}.${s.ext}`);
        const t = Date.now();
        const res = await fetch(`${base}/upload?lcd=${lcd}`, { method: 'POST', body: form, signal: AbortSignal.timeout(60000) });
        const j: any = await res.json();
        if (j.error) throw new Error(j.error);
        console.log(`[station] screen ${lcd + 1} uploaded (${Math.round(data.length / 1024)} kB, ${Date.now() - t} ms)`);
        s.uploadedAt = Date.now();
        if (s.data === data) s.changed = false;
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
    while (this.uploading) await sleep(200);
    await Promise.race([this.uploadDue(true), sleep(20000)]);
    await this.get(base, '/bye', 3000).catch(() => undefined);
  }
}
