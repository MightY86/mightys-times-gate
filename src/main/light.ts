// Times Gate ambient light: fixed setting from the app, or a color based on the agent status.
// Only sent when the desired setting changes.
import type { Divoom } from './divoom';
import type { ClaudeStatus } from './claudeStatus';
import type { TextKey } from './i18n';

export type LightMood = 'thinking' | 'reading' | 'coding' | 'waiting' | 'done';

export interface LightConfig {
  on: boolean;
  brightness: number;
  color: string;
  /** Number of the light effect on the device (0–11). */
  effect: number;
  /** Color cycles through the spectrum on its own (ColorCycle). */
  colorCycle: boolean;
  /** Color follows the agent status; without activity the fixed color applies. */
  followClaude: boolean; // Legacy enable flag also read by the station firmware.
  agent?: 'Claude' | 'Codex';
  colors: Record<LightMood, string>;
  /** Seconds without an event after which the fixed color applies again. */
  idleAfter: number;
}

export function defaultLight(): LightConfig {
  return {
    on: true,
    brightness: 100,
    color: '#f6700e',
    effect: 0,
    colorCycle: false,
    followClaude: false,
    colors: { thinking: '#b96bff', reading: '#00f0ff', coding: '#ff2a6d', waiting: '#fcee0a', done: '#39ff14' },
    idleAfter: 120,
  };
}

// Tools that count as coding or reading
const CODE = /^(Edit|Write|NotebookEdit|Bash|PowerShell)$/;
const RESEARCH = /^(Read|Grep|Glob|WebSearch|WebFetch|Agent|Task|ToolSearch|Skill)$|browser|read|search|find|navigate|get_page|screenshot|list/i;

export function claudeMood(c: ClaudeStatus, idleAfter: number, now = Date.now()): LightMood | null {
  if (!c.updatedAt) return null;
  const idle = (now - c.updatedAt) / 1000;
  if (c.state === 'working') {
    if (idle > Math.max(idleAfter, 600)) return null;
    if (CODE.test(c.tool)) return 'coding';
    if (c.tool && RESEARCH.test(c.tool)) return 'reading';
    return 'thinking';
  }
  if (idle > idleAfter) return null;
  if (c.state === 'waiting') return 'waiting';
  if (c.state === 'done') return 'done';
  return null;
}

/** Minimum interval between two light commands – tools sometimes change every second. */
const GAP_MS = 1500;

export class LightController {
  private device: any = null;     // last setting read from the device (for KeyOnOff, LightList …)
  private deviceIp = '';
  private sentKey = '';
  private sending = false;
  private lastSend = 0;
  private timer?: NodeJS.Timeout;
  private agents: Partial<Record<'Claude' | 'Codex', ClaudeStatus>> = {};
  public status = '';
  private describe: (() => string) | null = null;

  constructor(
    private getDivoom: () => Divoom,
    private getConfig: () => LightConfig | undefined,
    private onStatus: (text: string) => void,
    private t: (key: TextKey, ...args: (string | number)[]) => string,
  ) {
    // Detect time-based transitions (e.g. "done" → idle) even without a new event
    setInterval(() => this.update(), 5000);
  }

  setAgent(agent: 'Claude' | 'Codex', c: ClaudeStatus): void {
    this.agents[agent] = c;
    this.update();
  }

  reapply(): void {
    this.sentKey = '';
    void this.update();
  }

  /** Read the device's setting (e.g. as the initial value for the app). */
  async read(): Promise<any> {
    const d = this.getDivoom();
    const info = await d.getRGBInfo();
    this.device = info;
    this.deviceIp = d.ip;
    return info;
  }

  /** The setting the device should have right now. */
  private wanted(cfg: LightConfig): { body: any; mood: LightMood | null } | null {
    if (!this.device) return null;
    const status = this.agents[cfg.agent ?? 'Claude'];
    const mood = cfg.followClaude && status ? claudeMood(status, Number(cfg.idleAfter) || 120) : null;
    const index = Number(this.device.SelectLightIndex) || 0;
    const list = (this.device.LightList ?? [{ SelectEffect: 0 }]).map((l: any, i: number) =>
      i === index ? { ...l, SelectEffect: Math.round(Number(cfg.effect) || 0) } : l);
    const body = {
      OnOff: cfg.on ? 1 : 0,
      KeyOnOff: this.device.KeyOnOff ?? 1,
      Brightness: Math.max(0, Math.min(100, Math.round(Number(cfg.brightness)))),
      SelectLightIndex: index,
      // No color cycling while showing a status color, otherwise the status color wouldn't be visible
      ColorCycle: cfg.colorCycle && !mood ? 1 : 0,
      Color: mood ? cfg.colors[mood] : cfg.color,
      LightList: list,
    };
    return { body, mood };
  }

  async update(): Promise<void> {
    const cfg = this.getConfig();
    const d = this.getDivoom();
    if (!cfg || !d.ip || this.sending) return;
    try {
      if (!this.device || this.deviceIp !== d.ip) {
        this.sending = true;
        await this.read();
        this.sending = false;
      }
      const w = this.wanted(cfg);
      if (!w) return;
      const key = JSON.stringify([w.body, w.mood, cfg.agent]);
      if (key === this.sentKey) return;
      const wait = this.lastSend + GAP_MS - Date.now();
      if (wait > 0) {
        clearTimeout(this.timer);
        this.timer = setTimeout(() => this.update(), wait);
        return;
      }
      this.sending = true;
      this.lastSend = Date.now();
      await d.setRGBInfo(w.body);
      this.sentKey = key;
      this.device = { ...this.device, ...w.body };
      const { mood, body } = w;
      this.report(() => {
        const what = mood ? this.t('lightAgent', cfg.agent ?? 'Claude', this.t(mood)) : this.t(cfg.on ? 'lightFixed' : 'lightOff');
        return this.t('light', `${what} (${body.Color})`);
      });
    } catch (e: any) {
      this.report(() => this.t('light', e.message ?? e));
      return; // next attempt on the 5 s tick
    } finally {
      this.sending = false;
    }
    // The desired setting may have changed while sending
    const now = this.getConfig();
    const again = now && this.wanted(now);
    if (again && JSON.stringify([again.body, again.mood, now.agent]) !== this.sentKey) setTimeout(() => this.update(), 100);
  }

  /** Build the status text again, e.g. after the language changed. */
  relabel(): void {
    if (this.describe) this.report(this.describe);
  }

  private report(describe: () => string): void {
    this.describe = describe;
    this.status = describe();
    this.onStatus(this.status);
  }
}
