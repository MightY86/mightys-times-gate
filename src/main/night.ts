// Night mode: between two times of day the screens are switched off (or dimmed) and the ambient light goes off.
// The app does this while it runs; the ESP32 station does the same in idle mode (it gets the setting from the app).
import type { Divoom } from './divoom';

/** A time span on some weekdays; one that runs past midnight belongs to the day it starts on. */
export interface NightRule {
  /** Weekdays, 0 = Sunday … 6 = Saturday. */
  days: number[];
  /** Local time "HH:MM". */
  from: string;
  to: string;
}

export interface NightConfig {
  enabled: boolean;
  rules: NightRule[];
  /** Older configurations: one span for every day (converted to `rules`). */
  from?: string;
  to?: string;
  /** off: screens off; dim: screens dimmed to `dim` percent. */
  screens: 'off' | 'dim';
  dim: number;
  /** Ambient light off at night. */
  light: boolean;
}

export function defaultNight(): NightConfig {
  return { enabled: false, rules: [{ days: [0, 1, 2, 3, 4, 5, 6], from: '23:00', to: '07:00' }], screens: 'off', dim: 10, light: true };
}

/** Rules of a configuration, also of an older one with a single span. */
export function nightRules(cfg: NightConfig | undefined): NightRule[] {
  if (!cfg) return [];
  if (Array.isArray(cfg.rules)) return cfg.rules;
  return cfg.from && cfg.to ? [{ days: [0, 1, 2, 3, 4, 5, 6], from: cfg.from, to: cfg.to }] : [];
}

/** "HH:MM" → minutes since midnight. */
export function minutes(hhmm: string): number {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(hhmm).trim());
  return m ? (Number(m[1]) % 24) * 60 + Math.min(59, Number(m[2])) : 0;
}

/** The rule that applies right now, or null. */
export function activeRule(cfg: NightConfig | undefined, now = new Date()): NightRule | null {
  if (!cfg?.enabled) return null;
  const m = now.getHours() * 60 + now.getMinutes();
  const today = now.getDay();
  const yesterday = (today + 6) % 7;
  for (const r of nightRules(cfg)) {
    const from = minutes(r.from);
    const to = minutes(r.to);
    if (from === to || !r.days?.length) continue;
    if (from < to ? r.days.includes(today) && m >= from && m < to
      : (r.days.includes(today) && m >= from) || (r.days.includes(yesterday) && m < to)) return r;
  }
  return null;
}

export function nightActive(cfg: NightConfig | undefined, now = new Date()): boolean {
  return activeRule(cfg, now) !== null;
}

export class NightController {
  /** Night mode is on right now (as applied to the device). */
  active = false;
  private applied: boolean | null = null;
  private appliedDevice?: Divoom;
  private verifyAfter = 0;
  private busy = false;

  constructor(
    private getDivoom: () => Divoom,
    private getConfig: () => { night?: NightConfig; brightness: number },
    /** Night mode began or ended (ended: everything is sent again). */
    private onChange: (active: boolean, ended: boolean) => void,
  ) {
    setInterval(() => this.update(), 15000);
  }

  /** Screens are off: nothing needs to be sent to them. */
  get dark(): boolean {
    return this.active && this.getConfig().night?.screens === 'off';
  }

  reapply(): void {
    this.applied = null;
    void this.update();
  }

  async update(): Promise<void> {
    if (this.busy) return;
    const cfg = this.getConfig();
    const want = nightActive(cfg.night);
    this.until = activeRule(cfg.night)?.to ?? '';
    const d = this.getDivoom();
    if (!d.ip) return;
    // Settings changed during the night (e.g. dimmed instead of off): apply again
    const key = want ? JSON.stringify(cfg.night) : '';
    const unchanged = want === this.applied && key === this.key && d === this.appliedDevice;
    if (unchanged && (!this.dark || Date.now() < this.verifyAfter)) return;
    this.busy = true;
    try {
      // Check after the initial light update, then once a minute while dark.
      // A reboot or a handover from the station can wake the screens.
      if (unchanged && (await d.ping()).OnOff === 0) {
        this.verifyAfter = Date.now() + 60000;
        return;
      }
      this.applied = null; // A timed-out command may still have reached the device.
      if (want) {
        if (cfg.night!.screens === 'off') await d.setScreen(false);
        else {
          await d.setScreen(true);
          await d.setBrightness(Math.max(0, Math.min(100, Number(cfg.night!.dim) || 0)));
        }
        console.log(`[night] night mode (${cfg.night!.screens})`);
      } else {
        // also at the start: the screens may still be off from a night mode that ended while the app wasn't running
        await d.setScreen(true);
        if (this.active) {
          await d.setBrightness(cfg.brightness);
          console.log('[night] night mode over, sending all screens again');
        }
      }
      const ended = this.active && !want;
      this.active = want;
      this.applied = want;
      this.appliedDevice = d;
      this.verifyAfter = Date.now() + 15000;
      this.key = key;
      this.onChange(want, ended);
    } catch (e: any) {
      console.error(`[night] ${e.message ?? e}`);
    } finally {
      this.busy = false;
    }
  }

  private key = '';
  /** End of the current night ("HH:MM"). */
  until = '';
}
