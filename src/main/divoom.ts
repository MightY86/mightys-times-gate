// Client für die lokale HTTP-API der Times Gate.
// POST http://<ip>:9000/divoom_api, JSON mit "Command" (anders als beim Pixoo-64: Port 80, /post).

export const LCD_COUNT = 5;
export const SIZE = 128;
/** Pause zwischen zwei Befehlen an das Gerät. */
const GAP_MS = 500;

export interface DivoomDevice {
  DeviceName: string;
  DeviceId: number;
  DevicePrivateIP: string;
  DeviceMac: string;
}

export class Divoom {
  private queue: Promise<unknown> = Promise.resolve();
  // Aufsteigend auch über App-Neustarts hinweg (Sekunden seit 1970), damit das Gerät nie eine "alte" Nummer sieht.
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

  /** Befehle laufen strikt nacheinander – das Gerät verträgt keine parallelen Uploads. */
  command(body: object, timeoutMs = 8000): Promise<any> {
    const run = this.queue.then(() => this.post(body, timeoutMs));
    // Atempause nach jedem Befehl: dicht aufeinander folgende Uploads haben das Gerät abstürzen lassen.
    this.queue = run.catch(() => undefined).then(() => new Promise((r) => setTimeout(r, GAP_MS)));
    return run;
  }

  /** Ein 128x128-JPEG (Base64) auf einen der 5 Screens (0..4) legen. */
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

  /** Das Gerät holt sich ein (animiertes) GIF selbst von der URL und spielt es in Schleife ab. */
  playGif(lcd: number, url: string): Promise<any> {
    const lcdArray = Array.from({ length: LCD_COUNT }, (_, i) => (i === lcd ? 1 : 0));
    return this.command({ Command: 'Device/PlayGif', LcdArray: lcdArray, FileName: [url] }, 25000);
  }

  setBrightness(value: number): Promise<any> {
    return this.command({ Command: 'Channel/SetBrightness', Brightness: Math.round(value) });
  }

  /** Umgebungslicht lesen: { OnOff, KeyOnOff, Brightness, SelectLightIndex, ColorCycle, Color, LightList: [{ SelectEffect }] }. */
  getRGBInfo(): Promise<any> {
    return this.command({ Command: 'Channel/GetRGBInfo' }, 4000);
  }

  /** Umgebungslicht setzen – das Gerät erwartet immer die vollständige Einstellung (Felder wie bei getRGBInfo). */
  setRGBInfo(info: object): Promise<any> {
    return this.command({ Command: 'Channel/SetRGBInfo', ...info }, 4000);
  }

  ping(): Promise<any> {
    return this.command({ Command: 'Channel/GetOnOffScreen' }, 4000);
  }
}

/** Fragt Divooms Dienst nach Geräten im selben LAN (so findet auch die Handy-App das Gerät). */
export async function discover(): Promise<DivoomDevice[]> {
  const res = await fetch('https://app.divoom-gz.com/Device/ReturnSameLANDevice', {
    method: 'POST',
    signal: AbortSignal.timeout(10000),
  });
  const json: any = await res.json();
  return json.DeviceList ?? [];
}
