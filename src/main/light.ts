// Times Gate ambient light: fixed setting from the app, or a color based on the Claude status.
// Only sent when the desired setting changes.
import type { Divoom } from './divoom';
import type { ClaudeStatus } from './claudeStatus';
import type { TextKey } from './i18n';

export type LightMood = 'denkt' | 'liest' | 'codet' | 'wartet' | 'fertig';

export interface LightConfig {
  an: boolean;
  helligkeit: number;
  farbe: string;
  /** Number of the light effect on the device (0–11). */
  effekt: number;
  /** Color cycles through the spectrum on its own (ColorCycle). */
  farbwechsel: boolean;
  /** Color follows the Claude status; without activity the fixed color applies. */
  claude: boolean;
  farben: Record<LightMood, string>;
  /** Seconds without an event after which the fixed color applies again. */
  ruheNach: number;
}

export function defaultLight(): LightConfig {
  return {
    an: true,
    helligkeit: 100,
    farbe: '#f6700e',
    effekt: 0,
    farbwechsel: false,
    claude: false,
    farben: { denkt: '#b96bff', liest: '#00f0ff', codet: '#ff2a6d', wartet: '#fcee0a', fertig: '#39ff14' },
    ruheNach: 120,
  };
}

// Tools that count as "codet" (coding) or "liest" (reading)
const CODE = /^(Edit|Write|NotebookEdit|Bash|PowerShell)$/;
const RESEARCH = /^(Read|Grep|Glob|WebSearch|WebFetch|Agent|Task|ToolSearch|Skill)$|browser|read|search|find|navigate|get_page|screenshot|list/i;

export function claudeMood(c: ClaudeStatus, ruheNach: number, now = Date.now()): LightMood | null {
  if (!c.updatedAt) return null;
  const idle = (now - c.updatedAt) / 1000;
  if (c.state === 'working') {
    if (idle > Math.max(ruheNach, 600)) return null;
    if (CODE.test(c.tool)) return 'codet';
    if (c.tool && RESEARCH.test(c.tool)) return 'liest';
    return 'denkt';
  }
  if (idle > ruheNach) return null;
  if (c.state === 'waiting') return 'wartet';
  if (c.state === 'done') return 'fertig';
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
  private claude: ClaudeStatus | null = null;
  public status = '';
  private describe: (() => string) | null = null;

  constructor(
    private getDivoom: () => Divoom,
    private getConfig: () => LightConfig | undefined,
    private onStatus: (text: string) => void,
    private t: (key: TextKey, ...args: (string | number)[]) => string,
  ) {
    // Detect time-based transitions (e.g. "fertig" → idle) even without a new event
    setInterval(() => this.update(), 5000);
  }

  setClaude(c: ClaudeStatus): void {
    this.claude = c;
    this.update();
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
    const mood = cfg.claude && this.claude ? claudeMood(this.claude, Number(cfg.ruheNach) || 120) : null;
    const index = Number(this.device.SelectLightIndex) || 0;
    const list = (this.device.LightList ?? [{ SelectEffect: 0 }]).map((l: any, i: number) =>
      i === index ? { ...l, SelectEffect: Math.round(Number(cfg.effekt) || 0) } : l);
    const body = {
      OnOff: cfg.an ? 1 : 0,
      KeyOnOff: this.device.KeyOnOff ?? 1,
      Brightness: Math.max(0, Math.min(100, Math.round(Number(cfg.helligkeit)))),
      SelectLightIndex: index,
      // No color cycling while showing a Claude color, otherwise the status color wouldn't be visible
      ColorCycle: cfg.farbwechsel && !mood ? 1 : 0,
      Color: mood ? cfg.farben[mood] : cfg.farbe,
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
      const key = JSON.stringify(w.body);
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
        const what = mood ? this.t('lightClaude', this.t(mood)) : this.t(cfg.an ? 'lightFixed' : 'lightOff');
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
    if (again && JSON.stringify(again.body) !== this.sentKey) setTimeout(() => this.update(), 100);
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
