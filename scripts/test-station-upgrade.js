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

// Exercise the renderer against a simulated OTA exchange without flashing hardware.
test('WiFi update keeps the dialog visible through upload, reboot and version verification', async t => {
  const { updateStation } = require('../dist/main/ota');
  const crypto = require('node:crypto');
  const elements = {};
  const $ = id => elements[id] ??= {
    addEventListener(name, fn) { this[name] = fn; },
    showModal() { this.open = true; },
    close() { this.open = false; },
    focus() {},
  };
  const events = {};
  const api = { on: (name, fn) => { events[name] = fn; } };
  require('node:vm').runInNewContext(fs.readFileSync('dist/renderer/installer.js', 'utf8'),
    { $, api, ui: (key, version) => [key, version].join(' ').trim() });
  const dialog = $('otaDialog');
  const status = $('otaStatus');
  const key = 'a'.repeat(64);
  const nonce = 'b'.repeat(64);
  const fw = { manifest: { version: '0.4.6' }, files: { 'tdisplay-firmware.bin': Uint8Array.of(0xe9) } };
  let uploaded = false;
  const check = label => {
    assert.equal(dialog.open, true);
    assert.equal(status.textContent, label);
    assert.equal($('otaProgress').hidden, false);
    assert.equal($('otaClose').disabled, true);
  };
  t.mock.method(global, 'fetch', async (url, opts) => {
    if (opts.method === 'POST') {
      check('otaUpload 0.4.6');
      uploaded = true;
      return Response.json({ ok: true });
    }
    check(uploaded ? 'otaRestart 0.4.6' : 'otaWorking');
    const version = uploaded ? '0.4.6' : '0.4.3';
    const client = new URL(url).searchParams.get('client');
    const proof = crypto.createHmac('sha256', key)
      .update(['station', client, nonce, 'tdisplay', version, 100].join(':')).digest('hex');
    return Response.json({ id: 'a'.repeat(12), board: 'tdisplay', version, size: 100, nonce, proof });
  });
  api.stationUpdate = () => updateStation('http://mock', fw, () => key, async () => true,
    (phase, version) => events.otaProgress({ phase, version }));
  await $('stationUpdate').click();
  assert.equal(status.textContent, 'otaUpdated 0.4.6');
  assert.equal(dialog.open, true);
  assert.equal($('otaProgress').hidden, true);
  assert.equal($('otaClose').disabled, false);
  dialog.close();
  api.stationUpdate = async () => 'failed';
  await $('stationUpdate').click();
  assert.equal(status.textContent, 'otaFailed');
  assert.equal(dialog.open, true);
  dialog.close();
  api.stationUpdate = async () => 'cancel';
  await $('stationUpdate').click();
  assert.equal(dialog.open, false);
});
