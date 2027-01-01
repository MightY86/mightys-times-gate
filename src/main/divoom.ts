// Client for the Times Gate's local HTTP API.
// POST http://<ip>:9000/divoom_api, JSON with "Command" (unlike the Pixoo-64: port 80, /post).
import os from 'node:os';

export const LCD_COUNT = 5;
export const SIZE = 128;
/** Pause between two commands sent to the device. */
const GAP_MS = 500;
const DRAW_GAP_MS = 1500;
const RECOVERY_MS = 5000;
class GateError extends Error {}

export interface DivoomDevice {
  DeviceName: string;
  DeviceId: number;
  DevicePrivateIP: string;
  DeviceMac: string;
}

export class Divoom {
  private queue: Promise<unknown> = Promise.resolve();
  private needsAck = false;
  private timeouts: number[] = [];
  private restartAfter = 0;
  private awaitingUpload = false;
  static autoRestartEnabled: (gate: Divoom) => boolean = () => false;
  static onTimeoutBurst: (gate: Divoom) => void = () => {};

  resetTimeouts(): void { this.timeouts = []; }

  private recordFailure(error: unknown): void {
    if (!(error instanceof Error)) return;
    const cause = error.cause as { code?: string } | undefined;
    if (error.name !== 'TimeoutError' && !(error instanceof GateError && /timeout|timed out/i.test(error.message))
        && !['ETIMEDOUT', 'UND_ERR_CONNECT_TIMEOUT', 'UND_ERR_HEADERS_TIMEOUT', 'UND_ERR_BODY_TIMEOUT'].includes(cause?.code ?? '')) return;
    const now = Date.now();
    if (this.awaitingUpload || now < this.restartAfter || !Divoom.autoRestartEnabled(this)) {
      this.resetTimeouts();
      return;
    }
    this.timeouts = this.timeouts.filter(t => now - t <= 120000);
    this.timeouts.push(now);
    if (this.timeouts.length >= 3) {
      this.resetTimeouts();
      Divoom.onTimeoutBurst(this);
    }
  }
  // Increasing even across app restarts (seconds since 1970), so the device never sees an "old" number.
  picId = Math.floor(Date.now() / 1000);

  /** Runs before every command, e.g. to wait until the ESP32 station has finished sending. */
  static beforeCommand: () => Promise<void> = async () => undefined;
  /** Images are not sent right now (night mode, screens off): checked just before each image leaves the queue. */
  static drawPaused: () => boolean = () => false;

  constructor(public ip: string, public port = 9000) {}

  private async post(body: object, timeoutMs: number): Promise<any> {
    try {
      return await this.request(body, timeoutMs);
    } catch (error) {
      this.recordFailure(error);
      throw error;
    }
  }

  // Restart and recovery probes use this directly, outside normal timeout counting.
  private async request(body: object, timeoutMs: number): Promise<any> {
    const res = await fetch(`http://${this.ip}:${this.port}/divoom_api`, {
      method: 'POST',
      redirect: 'error',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) throw new GateError(`Times Gate HTTP ${res.status}`);
    const json: any = await res.json();
    if (json.ReturnCode !== 0) {
      throw new GateError(json.ReturnMessage || `ReturnCode ${json.ReturnCode}`);
    }
    return json;
  }

  /** Commands run strictly one after another – the device can't handle parallel uploads. */
  private enqueue(draw: boolean, operation: () => Promise<any>): Promise<any> {
    const run = this.queue.then(async () => {
      await Divoom.beforeCommand();
      if (draw && Divoom.drawPaused()) return { skipped: true };
      // A timeout leaves the previous transfer's state unknown. Require a fresh
      // device response before sending more data. Calling ping() here would
      // enqueue it behind this very operation.
      if (draw && this.needsAck) {
        await this.post({ Command: 'Channel/GetOnOffScreen' }, 6000);
        await new Promise(resolve => setTimeout(resolve, GAP_MS));
        if (Divoom.drawPaused()) return { skipped: true };
      }
      if (draw) this.needsAck = true;
      const result = await operation();
      if (draw && !result.skipped) this.awaitingUpload = false;
      this.needsAck = result === 'offline';
      return result;
    });
    // Breather after every command: uploads in quick succession have crashed the device.
    const pause = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));
    const ready = run.then(
      () => pause(draw ? DRAW_GAP_MS : GAP_MS),
      () => {
        this.needsAck = true;
        return pause(RECOVERY_MS);
      },
    );
    this.queue = ready;
    // Keep waiting frames replaceable during the device's recovery interval.
    return draw ? run.finally(() => ready) : run;
  }

  command(body: object, timeoutMs = 8000): Promise<any> {
    return this.enqueue(false, () => this.post(body, timeoutMs));
  }

  /** One command, never retried. A restart can close the socket before its reply arrives. */
  reboot(progress: (step: 'sending' | 'waiting' | 'settling') => void,
      allowed: () => boolean = () => true): Promise<'accepted' | 'reachable' | 'offline' | 'cancel'> {
    return this.enqueue(false, async () => {
      if (!allowed()) return 'cancel';
      this.resetTimeouts();
      this.awaitingUpload = true;
      this.restartAfter = Date.now() + 15 * 60000;
      progress('sending');
      let accepted = false;
      try {
        await this.request({ Command: 'Device/SysReboot' }, 9000);
        accepted = true;
      } catch (e) {
        // The device itself sometimes returns "command timeout" before going offline.
        if (e instanceof GateError && !/timeout/i.test(e.message)) throw e;
      }
      progress('waiting');
      const start = Date.now();
      let replies = 0;
      let interrupted = false;
      while (Date.now() - start < 88000) {
        // The API can respond while the default apps are still loading on the LCDs.
        const settling = replies >= 2 && (interrupted || Date.now() - start >= 15000);
        const delay = settling ? 15000 : 2000;
        if (Date.now() - start + delay >= 90000) break;
        if (settling) progress('settling');
        await new Promise(resolve => setTimeout(resolve, delay));
        try {
          // Use the private transport here. ping() would queue behind the restart itself.
          const remaining = 90000 - (Date.now() - start);
          if (remaining <= 0) break;
          const status = await this.request({ Command: 'Channel/GetOnOffScreen' }, Math.min(6000, remaining));
          if (status.OnOff !== 0 && status.OnOff !== 1) throw new Error('Missing screen state');
          if (settling) return accepted ? 'accepted' : 'reachable';
          replies++;
        } catch {
          if (settling) progress('waiting');
          replies = 0;
          interrupted = true;
        }
      }
      return 'offline';
    });
  }

  /** Put a 128x128 JPEG (Base64) onto one of the 5 screens (0..4). */
  sendFrame(lcd: number, jpegBase64: string): Promise<any> {
    const lcdArray = Array.from({ length: LCD_COUNT }, (_, i) => (i === lcd ? 1 : 0));
    return this.enqueue(true, () => {
      // The station may report a higher ID during beforeCommand, after enqueueing.
      this.picId = Math.max(this.picId, Math.floor(Date.now() / 1000));
      return this.post({
        Command: 'Draw/SendHttpGif',
        LcdArray: lcdArray,
        PicNum: 1,
        PicWidth: SIZE,
        PicOffset: 0,
        PicID: this.picId++,
        PicSpeed: 1000,
        PicData: jpegBase64,
      }, 25000);
    });
  }

  /** The device fetches an (animated) GIF from the URL itself and plays it in a loop. */
  playGif(lcd: number, open: () => { url: string; waitForPlayback(): Promise<void>; close(): void }): Promise<any> {
    const lcdArray = Array.from({ length: LCD_COUNT }, (_, i) => (i === lcd ? 1 : 0));
    return this.enqueue(true, async () => {
      // Publish only at the head of the queue, never while an older GIF uses the same URL.
      const transfer = open();
      try {
        const startedAt = Date.now();
        await this.post({ Command: 'Device/PlayGif', LcdArray: lcdArray, FileName: [transfer.url] }, 25000);
        // PlayGif acknowledges the URL before the device has finished loading the GIF.
        await transfer.waitForPlayback();
        return { startedAt };
      } finally {
        transfer.close();
      }
    });
  }

  setBrightness(value: number): Promise<any> {
    return this.command({ Command: 'Channel/SetBrightness', Brightness: Math.round(value) });
  }

  /** Read the ambient light: { OnOff, KeyOnOff, Brightness, SelectLightIndex, ColorCycle, Color, LightList: [{ SelectEffect }] }. */
  getRGBInfo(): Promise<any> {
    return this.command({ Command: 'Channel/GetRGBInfo' }, 4000);
  }

  /** Set the ambient light – the device always expects the complete setting (same fields as getRGBInfo). */
  setRGBInfo(info: object): Promise<any> {
    return this.command({ Command: 'Channel/SetRGBInfo', ...info }, 4000);
  }

  /** Switch the five screens on or off (the content stays). */
  setScreen(on: boolean): Promise<any> {
    return this.command({ Command: 'Channel/OnOffScreen', OnOff: on ? 1 : 0 }, 4000);
  }

  ping(): Promise<any> {
    return this.command({ Command: 'Channel/GetOnOffScreen' }, 4000);
  }
}

/** Asks Divoom's service for devices on the same LAN (this is also how the phone app finds the device). */
async function discoverCloud(): Promise<DivoomDevice[]> {
  const res = await fetch('https://app.divoom-gz.com/Device/ReturnSameLANDevice', {
    method: 'POST',
    signal: AbortSignal.timeout(10000),
  });
  const json: any = await res.json();
  return json.DeviceList ?? [];
}

const PRIVATE = /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/;

/** Answers on port 9000 like a Times Gate? */
async function probe(ip: string): Promise<boolean> {
  try {
    const res = await fetch(`http://${ip}:9000/divoom_api`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ Command: 'Channel/GetOnOffScreen' }),
      signal: AbortSignal.timeout(1500),
    });
    const json: any = await res.json();
    return json?.ReturnCode === 0;
  } catch {
    return false;
  }
}

/**
 * Asks every address of the own local networks (the /24 around each private IPv4 address) on port 9000.
 * Works without the Divoom service and without an account.
 */
async function discoverLan(): Promise<DivoomDevice[]> {
  const candidates = new Set<string>();
  for (const list of Object.values(os.networkInterfaces())) {
    for (const a of list ?? []) {
      if (a.family !== 'IPv4' || a.internal || !PRIVATE.test(a.address)) continue;
      const prefix = a.address.split('.').slice(0, 3).join('.');
      for (let i = 1; i < 255; i++) if (`${prefix}.${i}` !== a.address) candidates.add(`${prefix}.${i}`);
    }
  }
  const queue = [...candidates];
  const found: string[] = [];
  const worker = async () => {
    for (let ip = queue.shift(); ip; ip = queue.shift()) if (await probe(ip)) found.push(ip);
  };
  await Promise.all(Array.from({ length: 64 }, worker));
  return found.sort().map((ip) => ({ DeviceName: 'Times Gate', DeviceId: 0, DevicePrivateIP: ip, DeviceMac: '' }));
}

/** Local network scan and Divoom's service together; devices from the service keep their name. */
export async function discover(): Promise<DivoomDevice[]> {
  const [cloud, lan] = await Promise.allSettled([discoverCloud(), discoverLan()]);
  const byIp = new Map<string, DivoomDevice>();
  if (lan.status === 'fulfilled') for (const d of lan.value) byIp.set(d.DevicePrivateIP, d);
  if (cloud.status === 'fulfilled') for (const d of cloud.value) byIp.set(d.DevicePrivateIP, d);
  if (!byIp.size && cloud.status === 'rejected' && lan.status === 'rejected') throw cloud.reason;
  return [...byIp.values()];
}
