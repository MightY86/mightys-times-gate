// Client for the Times Gate's local HTTP API.
// POST http://<ip>:9000/divoom_api, JSON with "Command" (unlike the Pixoo-64: port 80, /post).
import os from 'node:os';

export const LCD_COUNT = 5;
export const SIZE = 128;
/** Pause between two commands sent to the device. */
const GAP_MS = 500;

export interface DivoomDevice {
  DeviceName: string;
  DeviceId: number;
  DevicePrivateIP: string;
  DeviceMac: string;
}

export class Divoom {
  private queue: Promise<unknown> = Promise.resolve();
  private needsAck = false;
  // Increasing even across app restarts (seconds since 1970), so the device never sees an "old" number.
  picId = Math.floor(Date.now() / 1000);

  /** Runs before every command, e.g. to wait until the ESP32 station has finished sending. */
  static beforeCommand: () => Promise<void> = async () => undefined;
  /** Images are not sent right now (night mode, screens off): checked just before each image leaves the queue. */
  static drawPaused: () => boolean = () => false;

  constructor(public ip: string, public port = 9000) {}

  private async post(body: object, timeoutMs: number): Promise<any> {
    const res = await fetch(`http://${this.ip}:${this.port}/divoom_api`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) throw new Error(`Times Gate HTTP ${res.status}`);
    const json: any = await res.json();
    if (json.ReturnCode !== 0) {
      throw new Error(json.ReturnMessage || `ReturnCode ${json.ReturnCode}`);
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
        await this.post({ Command: 'Channel/GetOnOffScreen' }, 4000);
        await new Promise(resolve => setTimeout(resolve, GAP_MS));
        if (Divoom.drawPaused()) return { skipped: true };
      }
      if (draw) this.needsAck = true;
      const result = await operation();
      this.needsAck = false;
      return result;
    });
    // Breather after every command: uploads in quick succession have crashed the device.
    const ready = run.catch(() => undefined).then(() => new Promise<void>((r) => setTimeout(r, GAP_MS)));
    this.queue = ready;
    // Keep waiting frames replaceable during the device's recovery interval.
    return draw ? run.finally(() => ready) : run;
  }

  command(body: object, timeoutMs = 8000): Promise<any> {
    return this.enqueue(false, () => this.post(body, timeoutMs));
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
