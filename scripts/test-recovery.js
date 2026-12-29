// Run after npm run build. All network and screen interactions are simulated.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { Divoom } = require('../dist/main/divoom');
const { Station } = require('../dist/main/station');

test('a second screen waits for GIF playback, including after a failed download', async t => {
  const gate = new Divoom('mock');
  const calls = [];
  t.mock.method(global, 'fetch', async (_, init) => {
    calls.push(JSON.parse(init.body).Command);
    return Response.json({ ReturnCode: 0 });
  });
  const download = Promise.withResolvers();
  const gif = gate.playGif(2, () => ({ url: 'http://mock/feed.gif', waitForPlayback: () => download.promise, close() {} }));
  const jpeg = gate.sendFrame(4, 'jpeg');
  await new Promise(resolve => setTimeout(resolve, 600));
  assert.deepEqual(calls, ['Device/PlayGif']);
  download.reject(new Error('download failed'));
  await assert.rejects(gif, /download failed/);
  await jpeg;
  assert.deepEqual(calls, ['Device/PlayGif', 'Channel/GetOnOffScreen', 'Draw/SendHttpGif']);
});

test('a lost GPU process and two lost contexts trigger one fresh render per screen', () => {
  const renderer = fs.readFileSync(require.resolve('../dist/renderer/renderer.js'), 'utf8');
  const source = renderer.slice(renderer.indexOf('function replaceCanvas('), renderer.indexOf('function buildScreens('));
  const timers = new Map();
  const element = () => ({
    cloneNode: element, replaceWith() {}, getContext: () => ({}),
    addEventListener(event, callback) { this[event] = callback; },
  });
  const slots = Array.from({ length: 5 }, (_, index) => ({ index, canvas: element() }));
  const old = slots.map(s => s.canvas);
  const sent = [];
  const env = {
    slots, startSlot: slot => sent.push(slot.index),
    clearTimeout: id => timers.delete(id),
    window: { setTimeout(fn) { timers.set(1, fn); return 1; } },
  };
  vm.runInNewContext(source, env);
  slots.forEach(s => env.watchCanvas(s.canvas, s.index));
  env.recoverGraphics();
  old[0].contextlost();
  old[3].contextlost();
  for (const fn of timers.values()) fn();
  assert.deepEqual(sent, [0, 1, 2, 3, 4]);
  slots.forEach(s => {
    assert.notEqual(s.canvas, old[s.index]);
    assert.equal(typeof s.canvas.contextlost, 'function');
  });
});

test('after sleep, restore PC screens even if the first hello response was lost', async t => {
  let time = Date.now();
  t.mock.method(Date, 'now', () => time);
  t.mock.method(global, 'setInterval', () => {});
  let hello = 0, restored = 0, pic = 0;
  t.mock.method(global, 'fetch', async url => {
    if (url.endsWith('/status')) return Response.json({ slots: [] });
    hello++;
    if (hello === 2) throw new Error('dropped response');
    return Response.json({ mode: 'pc', was: 'pc', busy: false, pic: hello });
  });
  const station = new Station(() => ({ station: { address: 'mock' }, picId: 0 }),
    () => restored++, () => {}, () => ({}), id => { pic = id; });
  station.start();
  await station.ready();
  time += 65000;
  await station.ready();
  time += 15000;
  await Promise.all([station.ready(), station.ready()]);
  assert.equal(hello, 3);
  assert.equal(restored, 1);
  assert.equal(pic, 3);
});

test('PC waits through a dropped heartbeat and a long station GIF before drawing', async t => {
  let time = Date.now(), hello = 0;
  t.mock.method(Date, 'now', () => time);
  t.mock.method(global, 'setInterval', () => {});
  t.mock.method(global, 'setTimeout', (fn, delay) => { time += delay; queueMicrotask(fn); });
  t.mock.method(global, 'fetch', async url => {
    if (url.endsWith('/status')) return Response.json({ board: 'esp32', fw: '0.4.7', slots: [] });
    hello++;
    if (hello === 2) throw Error('busy streaming the file');
    return Response.json({ mode: 'pc', was: 'pc', busy: hello < 36 });
  });
  const station = new Station(() => ({ station: { address: 'mock' }, picId: 1 }),
    () => {}, () => {}, () => ({}), () => {});
  station.start();
  await station.ready();
  assert.equal(hello, 36);
});

test('same LCD reuses one URL, serves current bytes in order and removes them after playback', async t => {
  const { GifMedia } = require('../dist/main/gifMedia');
  const media = new GifMedia();
  const server = require('node:http').createServer(media.serve);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const origin = 'http://127.0.0.1:' + server.address().port;
  const gate = new Divoom('127.0.0.1');
  const urls = [], bytes = [];
  const request = global.fetch;
  t.mock.method(global, 'fetch', async (_, init) => {
    const url = JSON.parse(init.body).FileName[0];
    urls.push(url);
    const head = await request(url, { method: 'HEAD' });
    assert.equal(head.status, 200);
    const response = await request(url);
    assert.match(response.headers.get('cache-control'), /no-store/);
    bytes.push(await response.text());
    return Response.json({ ReturnCode: 0 });
  });
  const play = value => gate.playGif(2, () => media.open(2, gate.ip, origin, Buffer.from(value), 'timeout'));
  await Promise.all([play('first'), play('second')]);
  assert.deepEqual(urls, [origin + '/m/s3.gif', origin + '/m/s3.gif']);
  assert.deepEqual(bytes, ['first', 'second']);
  assert.equal((await request(urls[0])).status, 404);
  const other = media.open(1, '192.0.2.1', origin, Buffer.from('private'), 'timeout');
  assert.notEqual(other.url, urls[0]);
  assert.equal((await request(other.url)).status, 404);
  other.close();
  global.fetch.mock.mockImplementation(async () => { throw Error('offline'); });
  await assert.rejects(play('failed'), /offline/);
  assert.equal((await request(urls[0])).status, 404);
});
