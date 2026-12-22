import fs from 'node:fs';
import type { StationConfig } from './station';

// Keep the previous file intact if setup or Windows interrupts a save.
export function writeSettings(file: string, value: unknown): void {
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(value, null, 2));
  fs.renameSync(tmp, file);
}

/** Older versions enabled the station by storing an address. An explicit
 * opt-out always wins, including when a backup still says "enabled". */
export function stationSettingsFrom(current?: Partial<StationConfig>, previous?: StationConfig): StationConfig | undefined {
  if (!current && !previous) return undefined;
  const address = current?.address ?? previous?.address ?? '';
  const enabled = current?.enabled ?? previous?.enabled ?? !!address.trim();
  return {
    ...previous, ...current, enabled, address,
    idle: current?.idle ?? previous?.idle ?? [],
  };
}

export function readStationBackup(file: string): StationConfig | undefined {
  try {
    const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (typeof saved.enabled === 'boolean' && typeof saved.address === 'string' && Array.isArray(saved.idle)) return saved;
  } catch { /* No backup before the first upgrade. */ }
  return undefined;
}
