import crypto from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';

type Firmware = { manifest: { version: string }; files: Record<string, Uint8Array> };
type Result = 'usb' | 'pair' | 'current' | 'cancel' | 'updated' | 'reboot' | 'failed';

export function newerFirmware(installed: string, bundled: string): boolean {
  const valid = /^\d+\.\d+\.\d+$/;
  return valid.test(installed) && valid.test(bundled) && bundled.localeCompare(installed, 'en', { numeric: true }) > 0;
}

export function firmwareUpdate(board: string, installed: string, bundled: string, storage?: number) {
  if (!['tdisplay', 'esp32'].includes(board) || !newerFirmware(installed, bundled)) return null;
  // /status reports LittleFS capacity. Only the 16 MB layout has a second
  // firmware slot (9.9 MB for files vs. at most 0x4F0000 on smaller boards).
  const singleSlot = storage !== undefined && storage > 0 && storage <= 0x4F0000;
  return { installed, bundled, usb: singleSlot || newerFirmware(installed, '0.4.3') };
}

/** Only authorize the bundled binary for the paired station's own board. */
export async function updateStation(base: string, fw: Firmware, keyFor: (id: string) => string | undefined,
  confirm: (board: string, from: string, to: string) => Promise<boolean>,
  progress: (phase: 'upload' | 'restart', version: string) => void = () => {}): Promise<Result> {
  const version = fw.manifest.version;
  const probe = async () => {
    const client = crypto.randomBytes(16).toString('hex');
    const res = await fetch(base + '/ota?client=' + client, { redirect: 'error', signal: AbortSignal.timeout(6000) });
    if (res.status === 404 || res.status === 409) return 'usb';
    if (!res.ok) throw new Error('Station unavailable');
    const { id, board, version, size, nonce, proof } = await res.json() as Record<string, any>;
    if (!/^[a-f0-9]{12}$/.test(id) || !['tdisplay', 'esp32'].includes(board) ||
        !/^\d+\.\d+\.\d+$/.test(version) || !Number.isSafeInteger(size) || !/^[a-f0-9]{64}$/.test(nonce)) return 'failed';
    const key = keyFor(id);
    if (!key || !/^[a-f0-9]{64}$/.test(proof)) return 'pair';
    const sign = (message: string) => crypto.createHmac('sha256', key).update(message).digest('hex');
    const mac = sign(['station', client, nonce, board, version, size].join(':'));
    if (!crypto.timingSafeEqual(Buffer.from(mac), Buffer.from(proof))) return 'pair';
    return { id, board, version, size, nonce, sign };
  };
  const first = await probe();
  if (typeof first === 'string') return first;
  if (!newerFirmware(first.version, version)) return 'current';
  const bytes = fw.files[first.board + '-firmware.bin'];
  if (!bytes?.length || bytes.length > first.size || bytes[0] !== 0xe9) return 'failed';
  if (!await confirm(first.board, first.version, version)) return 'cancel';
  // The dialog may have been open for longer than the challenge lifetime.
  const station = await probe();
  if (typeof station === 'string' || station.id !== first.id || station.board !== first.board ||
      station.version !== first.version || station.size !== first.size) return 'failed';
  const sha = crypto.createHash('sha256').update(bytes).digest('hex');
  const size = String(bytes.length);
  const auth = station.sign(['flash', station.nonce, station.board, size, sha].join(':'));
  const body = new FormData();
  body.append('file', new Blob([new Uint8Array(bytes)]), 'firmware.bin');
  progress('upload', version);
  const result = await fetch(base + '/ota?' + new URLSearchParams({ size, sha, auth }), {
    method: 'POST', body, redirect: 'error', signal: AbortSignal.timeout(120000),
  });
  if (!result.ok || !(await result.json() as { ok?: boolean }).ok) return 'failed';
  progress('restart', version);
  const deadline = Date.now() + 60000;
  while (Date.now() < deadline) {
    await sleep(2000);
    const next = await probe().catch(() => undefined);
    if (next && typeof next !== 'string' && next.id === first.id && next.board === first.board && next.version === version) return 'updated';
  }
  return 'reboot';
}
