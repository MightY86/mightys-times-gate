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
  const gif = gate.playGif(2, 'http://mock/feed.gif', () => download.promise);
  const jpeg = gate.sendFrame(4, 'jpeg');
  await new Promise(resolve => setTimeout(resolve, 600));
  assert.deepEqual(calls, ['Device/PlayGif']);
  download.reject(new Error('download failed'));
  await assert.rejects(gif, /download failed/);
  await jpeg;
  assert.deepEqual(calls, ['Device/PlayGif', 'Draw/SendHttpGif']);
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
