// Umgebungslicht der Times Gate: feste Einstellung aus der App oder Farbe nach dem Claude-Status.
// Gesendet wird nur, wenn sich die gewünschte Einstellung ändert.
import type { Divoom } from './divoom';
import type { ClaudeStatus } from './claudeStatus';

export type LightMood = 'denkt' | 'liest' | 'codet' | 'wartet' | 'fertig';

export interface LightConfig {
  an: boolean;
  helligkeit: number;
  farbe: string;
  /** Nummer des Lichteffekts am Gerät (0–11). */
  effekt: number;
  /** Farbe wandert von selbst durch das Spektrum (ColorCycle). */
  farbwechsel: boolean;
  /** Farbe folgt dem Claude-Status; ohne Aktivität gilt die feste Farbe. */
  claude: boolean;
  farben: Record<LightMood, string>;
  /** Sekunden ohne Ereignis, nach denen wieder die feste Farbe gilt. */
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

// Werkzeuge, die als "codet" bzw. "liest" zählen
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

/** Mindestabstand zwischen zwei Lichtbefehlen – Werkzeuge wechseln manchmal im Sekundentakt. */
const GAP_MS = 1500;

export class LightController {
  private device: any = null;     // zuletzt gelesene Einstellung des Geräts (für KeyOnOff, LightList …)
  private deviceIp = '';
  private sentKey = '';
  private sending = false;
  private lastSend = 0;
  private timer?: NodeJS.Timeout;
  private claude: ClaudeStatus | null = null;
  public status = '';

  constructor(
    private getDivoom: () => Divoom,
    private getConfig: () => LightConfig | undefined,
    private onStatus: (text: string) => void,
  ) {
    // Zeitabhängige Wechsel (z.B. "fertig" → Ruhe) auch ohne neues Ereignis erkennen
    setInterval(() => this.update(), 5000);
  }

  setClaude(c: ClaudeStatus): void {
    this.claude = c;
    this.update();
  }

  /** Einstellung des Geräts lesen (z.B. als Startwert für die App). */
  async read(): Promise<any> {
    const d = this.getDivoom();
    const info = await d.getRGBInfo();
    this.device = info;
    this.deviceIp = d.ip;
    return info;
  }

  /** Die Einstellung, die jetzt am Gerät sein soll. */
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
      // Mit Claude-Farbe kein Farbwechsel, sonst wäre die Statusfarbe nicht zu sehen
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
      this.report(`Licht: ${w.mood ? `Claude ${w.mood}` : cfg.an ? 'feste Farbe' : 'aus'} (${w.body.Color})`);
    } catch (e: any) {
      this.report(`Licht: ${e.message ?? e}`);
      return; // nächster Versuch mit dem 5-s-Takt
    } finally {
      this.sending = false;
    }
    // Während des Sendens kann sich der Wunsch geändert haben
    const now = this.getConfig();
    const again = now && this.wanted(now);
    if (again && JSON.stringify(again.body) !== this.sentKey) setTimeout(() => this.update(), 100);
  }

  private report(text: string): void {
    this.status = text;
    this.onStatus(text);
  }
}
