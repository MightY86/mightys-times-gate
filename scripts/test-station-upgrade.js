// Run after npm run build. Use a temporary profile and a simulated station.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { stationSettingsFrom, readStationBackup, writeSettings } = require('../dist/main/stationSettings');
const { firmwareUpdate } = require('../dist/main/ota');
const { Station } = require('../dist/main/station');

test('upgrades restore station preferences without overriding an explicit opt-out', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'timesgate-profile-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'station-settings.json');
  const restore = current => stationSettingsFrom(current, readStationBackup(file));
  assert.equal(restore(), undefined);
  const settings = { enabled: true, address: 'timesgate.local', idle: ['live', 'last', 'off'], display: 20 };
  assert.deepEqual(restore({ address: settings.address }), { enabled: true, address: settings.address, idle: [] });
  writeSettings(file, settings);
  assert.deepEqual(restore(), settings);
  assert.deepEqual(restore({ address: settings.address }), settings);
  const disabled = restore({ enabled: false });
  assert.deepEqual(disabled, { ...settings, enabled: false });
  writeSettings(file, disabled);
  assert.deepEqual(restore(), disabled);
  assert.equal(restore({ enabled: true }).enabled, true);
});

test('recommend only newer firmware for a known board, with an appropriate install method', () => {
  assert.equal(firmwareUpdate('tdisplay', '0.4.3', '0.4.3'), null);
  assert.equal(firmwareUpdate('esp32', '0.5.0', '0.4.3'), null);
  assert.equal(firmwareUpdate('unknown', '0.4.0', '0.4.3'), null);
  assert.equal(firmwareUpdate('tdisplay', 'dev', '0.4.3'), null);
  assert.equal(firmwareUpdate('tdisplay', '0.4.0', '0.4.3', 10354688).usb, true);
  assert.equal(firmwareUpdate('esp32', '0.4.3', '0.4.4', 0x4F0000).usb, true);
  assert.deepEqual(firmwareUpdate('tdisplay', '0.4.9', '0.4.10', 10354688),
    { installed: '0.4.9', bundled: '0.4.10', usb: false });
});

test('a late station reports its version, replays it to the UI and clears the notice after updating', async t => {
  let online = false;
  let version = '0.4.0';
  const notices = [];
  t.mock.method(global, 'setInterval', () => {});
  t.mock.method(global, 'fetch', async url => {
    if (!online) throw new Error('offline');
    if (url.endsWith('/status')) return Response.json({ board: 'tdisplay', fw: version, slots: [] });
    return Response.json({ mode: 'pc', was: 'pc', busy: false });
  });
  const station = new Station(() => ({ station: { enabled: true, address: 'mock' }, picId: 1 }),
    () => {}, () => {}, () => ({}), () => {},
    (board, installed) => notices.push(firmwareUpdate(board, installed, '0.4.3')));
  station.start();
  await station.ready();
  assert.equal(notices.length, 0);
  online = true;
  await station.beat();
  assert.equal(notices[0].installed, '0.4.0');
  station.relabel();
  assert.deepEqual(notices[1], notices[0]);
  version = '0.4.3';
  station.refreshFirmware();
  await station.beat();
  station.relabel();
  assert.equal(notices.at(-1), null);
});
