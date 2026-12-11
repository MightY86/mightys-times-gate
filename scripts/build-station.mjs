// Builds the station firmware for every supported board and collects what the app's installer writes to a board:
// station/firmware/ with manifest.json, the bootloader and firmware of each board, a partition table per flash size
// and boot_app0.bin. Needs PlatformIO (https://platformio.org); the app is packaged with these files.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const station = path.join(root, 'station');
const out = path.join(station, 'firmware');
const pio = path.join(os.homedir(), '.platformio', 'penv', process.platform === 'win32' ? 'Scripts' : 'bin', process.platform === 'win32' ? 'pio.exe' : 'pio');
const python = path.join(os.homedir(), '.platformio', 'penv', process.platform === 'win32' ? 'Scripts' : 'bin', process.platform === 'win32' ? 'python.exe' : 'python');
const framework = path.join(os.homedir(), '.platformio', 'packages', 'framework-arduinoespressif32');

const BOARDS = [
  { id: 'tdisplay', name: 'LilyGO T-Display' },
  { id: 'esp32', name: 'ESP32' },
];
const LAYOUTS = ['4MB', '8MB', '16MB'];

if (!fs.existsSync(pio)) {
  console.error('PlatformIO not found (expected at ' + pio + '). Install it to build the station firmware.');
  process.exit(1);
}
const version = /-DSTATION_FW=\\"([^\\]+)\\"/.exec(fs.readFileSync(path.join(station, 'platformio.ini'), 'utf8'))?.[1] ?? 'dev';

execFileSync(pio, ['run', ...BOARDS.flatMap((b) => ['-e', b.id])], { cwd: station, stdio: 'inherit' });

fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });
for (const b of BOARDS) {
  const build = path.join(station, '.pio', 'build', b.id);
  fs.copyFileSync(path.join(build, 'bootloader.bin'), path.join(out, `${b.id}-bootloader.bin`));
  fs.copyFileSync(path.join(build, 'firmware.bin'), path.join(out, `${b.id}-firmware.bin`));
}
for (const l of LAYOUTS) {
  execFileSync(python, [path.join(framework, 'tools', 'gen_esp32part.py'), '-q',
    path.join(station, `partitions-${l.toLowerCase()}.csv`), path.join(out, `partitions-${l.toLowerCase()}.bin`)]);
}
fs.copyFileSync(path.join(framework, 'tools', 'partitions', 'boot_app0.bin'), path.join(out, 'boot_app0.bin'));

// Addresses on a classic ESP32
const manifest = {
  version,
  chip: 'ESP32',
  boards: BOARDS,
  layouts: Object.fromEntries(LAYOUTS.map((l) => [l, `partitions-${l.toLowerCase()}.bin`])),
  parts: [
    { address: 0x1000, file: '{board}-bootloader.bin' },
    { address: 0x8000, file: '{layout}' },
    { address: 0xe000, file: 'boot_app0.bin' },
    { address: 0x10000, file: '{board}-firmware.bin' },
  ],
};
fs.writeFileSync(path.join(out, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
for (const f of fs.readdirSync(out)) console.log(`${f}  ${Math.round(fs.statSync(path.join(out, f)).size / 1024)} kB`);
