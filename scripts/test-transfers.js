// Run with node --test scripts/test-transfers.js after npm run build.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const crypto = require('node:crypto');
const { Divoom } = require('../dist/main/divoom');
const { updateStation } = require('../dist/main/ota');

test('returning to status A while B is uploading sends A once more', async () => {
  const renderer = fs.readFileSync(require.resolve('../dist/renderer/renderer.js'), 'utf8');
  const source = renderer.slice(renderer.indexOf('function hashBytes('), renderer.indexOf('function redraw('));
  const sent = [];
  let finish;
  const env = {
    api: { sendFrame: async (_, data) => {
      sent.push(data);
      if (data === '2') await new Promise(resolve => { finish = resolve; });
      return { ok: true };
    } },
    config: { live: true, deviceIp: 'mock' }, SIZE: 128, ui() {}, setStatus() {},
  };
  vm.runInNewContext(source, env);
  let image = 1;
  const slot = {
    mod: { sendGap: 0 }, lastSendAt: 0, sentHash: -1,
    g: { getImageData: () => ({ data: [image] }) },
    canvas: { toDataURL: () => 'jpeg,' + image },
  };
  env.queueFrame(slot);
  await new Promise(setImmediate);
  image = 2;
  env.queueFrame(slot);
  env.queueFrame(slot);
  image = 1;
  env.queueFrame(slot);
  finish();
  await new Promise(setImmediate);
  env.queueFrame(slot);
  assert.deepEqual(sent, ['1', '2', '1']);
});

test('JPEG gets its picture number after the ESP32 hands control back', async t => {
  const device = new Divoom('mock');
  const next = device.picId + 100;
  t.mock.method(Divoom, 'beforeCommand', async () => { device.picId = next; });
  t.mock.method(global, 'fetch', async (_, init) => {
    assert.equal(JSON.parse(init.body).PicID, next);
    return Response.json({ ReturnCode: 0 });
  });
  await device.sendFrame(0, 'jpeg');
  assert.equal(device.picId, next + 1);
});

test('WiFi update checks pairing, board, image and version after reboot', async t => {
  const id = 'aabbccddeeff';
  const key = crypto.randomBytes(32).toString('hex');
  const sign = text => crypto.createHmac('sha256', key).update(text).digest('hex');
  const bytes = fs.readFileSync('station/firmware/tdisplay-firmware.bin');
  const fw = { manifest: { version: '0.4.3' }, files: { 'tdisplay-firmware.bin': bytes } };
  let version = '0.4.2', nonce, uploads = 0, old = true;
  t.mock.method(global, 'fetch', async (url, opts) => {
    const args = new URL(url).searchParams;
    if (old) return new Response('', { status: 404 });
    if (opts.method !== 'POST') {
      nonce = crypto.randomBytes(32).toString('hex');
      const size = 0x300000;
      const proof = sign(['station', args.get('client'), nonce, 'tdisplay', version, size].join(':'));
      return Response.json({ id, nonce, board: 'tdisplay', version, size, proof });
    }
    const file = Buffer.from(await opts.body.get('file').arrayBuffer());
    assert.ok(file.equals(bytes));
    const sha = crypto.createHash('sha256').update(file).digest('hex');
    assert.equal(args.get('sha'), sha);
    assert.equal(args.get('size'), String(file.length));
    assert.equal(args.get('auth'), sign(['flash', nonce, 'tdisplay', file.length, sha].join(':')));
    uploads++;
    version = fw.manifest.version;
    return Response.json({ ok: true });
  });
  const run = (secret, yes) => updateStation('http://mock', fw, () => secret, async () => yes);
  assert.equal(await run(key, true), 'usb');
  old = false;
  assert.equal(await run('wrong', true), 'pair');
  assert.equal(await run(key, false), 'cancel');
  assert.equal(uploads, 0);
  assert.equal(await run(key, true), 'updated');
  assert.equal(await run(key, true), 'current');
  assert.equal(uploads, 1);
});

test('three busy projects replace pending status and NPC work without starving another screen', async () => {
  const renderer = fs.readFileSync(require.resolve('../dist/renderer/renderer.js'), 'utf8');
  const source = renderer.slice(renderer.indexOf('function hashBytes('), renderer.indexOf('function redraw('))
    + renderer.slice(renderer.indexOf('function startAnimated('), renderer.indexOf('function startSlot('));
  const history = [];
  const feed = Promise.withResolvers();
  const status = Promise.withResolvers();
  const npc = Promise.withResolvers();
  const timers = [];
  let project = 0;
  let activity = 0;
  const env = {
    config: { live: true, deviceIp: 'mock' }, SIZE: 128, MAX_FRAMES: 10,
    makeContext: () => ({}), setStatus() {}, ui() {},
    window: { setTimeout(fn) { timers.push(fn); return timers.length - 1; } },
    api: {
      sendFrame: async (index, jpeg) => {
        history.push([index, jpeg]);
        if (index === 0) await status.promise;
        return { ok: true };
      },
      playAnimation: async (index, frames) => {
        history.push([index, frames[0][0]]);
        await npc.promise;
        return { ok: true, bytes: 42 };
      },
    },
  };
  vm.runInNewContext(source, env);
  const frame = index => ({
    index, mod: { sendGap: 0 }, lastSendAt: 0, sentHash: -1,
    g: { getImageData: () => ({ data: [project, activity] }) },
    canvas: { toDataURL: () => 'jpeg,' + project + '-' + activity },
  });
  const agent = frame(0);
  const other = frame(4);
  const avatar = {
    index: 1, gen: 1,
    mod: { frames: 1, sendGap: 0, state: () => project, drawFrame() {} },
    g: { save() {}, restore() {}, fillRect() {}, putImageData() {},
      getImageData: () => ({ data: Uint8Array.of(project) }) },
  };
  env.queueUpload(2, () => feed.promise);
  env.queueFrame(agent);
  env.startAnimated(avatar, 1);
  env.queueFrame(other);
  for (activity = 1; activity <= 119; activity++) {
    project = activity % 3;
    env.queueFrame(agent);
    await timers[avatar.gapTimer]();
  }
  assert.deepEqual(history, []);
  feed.resolve();
  await new Promise(setImmediate);
  assert.deepEqual(history, [[0, '2-119']]);
  project = 1;
  env.queueFrame(agent);
  await timers[avatar.gapTimer]();
  status.resolve();
  await new Promise(setImmediate);
  assert.deepEqual(history, [[0, '2-119'], [1, 1]]);
  project = 0;
  env.queueFrame(agent);
  npc.resolve();
  await new Promise(setImmediate);
  assert.deepEqual(history, [[0, '2-119'], [1, 1], [4, '0-0'], [0, '0-120']]);
});

test('missing acknowledgement blocks the next upload until the gate responds', async t => {
  const gate = new Divoom('mock');
  const calls = [];
  t.mock.method(global, 'fetch', async (_, init) => {
    const body = JSON.parse(init.body);
    calls.push(body.PicData ?? body.Command);
    if (calls.length <= 2) throw Error('timeout');
    return Response.json({ ReturnCode: 0 });
  });
  await assert.rejects(gate.sendFrame(0, 'first'), /timeout/);
  await assert.rejects(gate.sendFrame(1, 'blocked'), /timeout/);
  await gate.sendFrame(2, 'latest');
  assert.deepEqual(calls, ['first', 'Channel/GetOnOffScreen', 'Channel/GetOnOffScreen', 'latest']);
});
