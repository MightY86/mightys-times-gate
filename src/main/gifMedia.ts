import type { RequestListener } from 'node:http';
import { setTimeout as sleep } from 'node:timers/promises';

interface Transfer {
  data: Buffer;
  device: string;
  complete: () => void;
}

/** One reusable URL per LCD, visible only to the requesting Times Gate during playback setup. */
export class GifMedia {
  private active = new Map<string, Transfer>();

  readonly serve: RequestListener = (req, res) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
    const transfer = this.active.get(req.url ?? '');
    const peer = req.socket.remoteAddress?.replace(/^::ffff:/, '');
    if (!transfer || peer !== transfer.device || (req.method !== 'GET' && req.method !== 'HEAD')) {
      res.writeHead(404).end();
      return;
    }
    // A delayed close from an earlier request must never acknowledge a newer GIF.
    if (req.method === 'GET') res.once('finish', transfer.complete);
    res.writeHead(200, { 'Content-Type': 'image/gif', 'Content-Length': transfer.data.length });
    res.end(req.method === 'HEAD' ? undefined : transfer.data);
  };

  open(lcd: number, device: string, origin: string, data: Buffer, timeoutMessage: string) {
    const path = '/m/s' + (lcd + 1) + '.gif';
    if (this.active.has(path)) throw new Error('GIF transfer already active');
    let complete!: () => void;
    const downloaded = new Promise<void>(resolve => { complete = resolve; });
    const transfer = { device, data, complete };
    this.active.set(path, transfer);
    return {
      url: origin + path,
      waitForPlayback: async () => {
        let timer: NodeJS.Timeout | undefined;
        const timeout = new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(new Error(timeoutMessage)), 30000);
        });
        await Promise.race([downloaded, timeout]).finally(() => clearTimeout(timer));
        await sleep(2000);
      },
      close: () => {
        if (this.active.get(path) === transfer) this.active.delete(path);
      },
    };
  }
}
