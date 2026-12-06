// Client for the Times Gate's local HTTP API.
// POST http://<ip>:9000/divoom_api, JSON with "Command" (unlike the Pixoo-64: port 80, /post).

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
  // Increasing even across app restarts (seconds since 1970), so the device never sees an "old" number.
  private picId = Math.floor(Date.now() / 1000);

  constructor(public ip: string, public port = 9000) {}

  private async post(body: object, timeoutMs: number): Promise<any> {
    const res = await fetch(`http://${this.ip}:${this.port}/divoom_api`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    });
    const json: any = await res.json();
    if (json.ReturnCode !== 0) {
      throw new Error(json.ReturnMessage || `ReturnCode ${json.ReturnCode}`);
    }
    return json;
  }

  /** Commands run strictly one after another – the device can't handle parallel uploads. */
  command(body: object, timeoutMs = 8000): Promise<any> {
    const run = this.queue.then(() => this.post(body, timeoutMs));
    // Breather after every command: uploads in quick succession have crashed the device.
    this.queue = run.catch(() => undefined).then(() => new Promise((r) => setTimeout(r, GAP_MS)));
    return run;
  }

  /** Put a 128x128 JPEG (Base64) onto one of the 5 screens (0..4). */
  sendFrame(lcd: number, jpegBase64: string): Promise<any> {
    const lcdArray = Array.from({ length: LCD_COUNT }, (_, i) => (i === lcd ? 1 : 0));
    return this.command(
      {
        Command: 'Draw/SendHttpGif',
        LcdArray: lcdArray,
        PicNum: 1,
        PicWidth: SIZE,
        PicOffset: 0,
        PicID: this.picId++,
        PicSpeed: 1000,
        PicData: jpegBase64,
      },
      25000,
    );
  }

  /** The device fetches an (animated) GIF from the URL itself and plays it in a loop. */
  playGif(lcd: number, url: string): Promise<any> {
    const lcdArray = Array.from({ length: LCD_COUNT }, (_, i) => (i === lcd ? 1 : 0));
    return this.command({ Command: 'Device/PlayGif', LcdArray: lcdArray, FileName: [url] }, 25000);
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

  ping(): Promise<any> {
    return this.command({ Command: 'Channel/GetOnOffScreen' }, 4000);
  }
}

/** Asks Divoom's service for devices on the same LAN (this is also how the phone app finds the device). */
export async function discover(): Promise<DivoomDevice[]> {
  const res = await fetch('https://app.divoom-gz.com/Device/ReturnSameLANDevice', {
    method: 'POST',
    signal: AbortSignal.timeout(10000),
  });
  const json: any = await res.json();
  return json.DeviceList ?? [];
}
