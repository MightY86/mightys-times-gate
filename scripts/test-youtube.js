// Offline tests with synthetic counts and keys. Build the app first.
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const { YoutubeStats, youtubeChannel, youtubeSource } = require('../dist/main/youtube');
const id = 'UC' + 'x'.repeat(22);
const key = 'example-key-for-offline-tests';

test('handles, links, IDs and public placeholder', () => {
  assert.equal(youtubeChannel(' @sample '), '@sample');
  assert.equal(youtubeChannel('https://www.youtube.com/@sample/videos?x=1'), '@sample');
  assert.equal(youtubeChannel('youtube.com/channel/' + id), id);
  assert.equal(youtubeChannel(id), id);
  for (const bad of ['@your-channel', '@sample&key=x', 'https://other.invalid/@sample', '']) {
    assert.equal(youtubeChannel(bad), undefined);
  }
});

test('one API request per channel per interval, positive delta, restart and midnight', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date(2026, 11, 12, 23, 58).getTime() });
  let count = 26, calls = 0, saved = {};
  const service = () => new YoutubeStats(() => key, structuredClone(saved), data => { saved = structuredClone(data); });
  t.mock.method(global, 'fetch', async (url, opts) => {
    calls++;
    assert.equal(new URL(url).searchParams.get('forHandle'), '@sample');
    assert.equal(url.includes(key), false);
    assert.equal(opts.headers['X-Goog-Api-Key'], key);
    assert.equal(opts.redirect, 'error');
    return Response.json({ items: [{ id, snippet: { title: 'Sample' }, statistics: { subscriberCount: String(count) } }] });
  });
  const s = service();
  const [a, b] = await Promise.all([s.read('@sample', 60), s.read('youtube.com/@sample', 60)]);
  assert.equal(calls, 1);
  assert.equal(a.count, 26);
  assert.equal(b.gain, 0);
  count++;
  t.mock.timers.tick(60000);
  const next = await s.read('@sample', 60);
  assert.equal(next.count, 27);
  assert.equal(next.today, 1);
  assert.equal(next.gain, 1);
  assert.equal((await service().read('@sample', 60)).today, 1);
  t.mock.timers.tick(60000);
  assert.equal((await s.read('@sample', 60)).today, 0);
});

test('missing key, hidden statistics and quota errors never invent a count', async t => {
  const s = new YoutubeStats(() => key, {}, () => {});
  assert.equal((await new YoutubeStats(() => '', {}, () => {}).read('@sample', 60)).error, 'key');
  t.mock.method(global, 'fetch', async () => Response.json({ items: [{ id, statistics: { hiddenSubscriberCount: true } }] }));
  assert.equal((await s.read('@sample', 60)).error, 'hidden');
  global.fetch.mock.mockImplementation(async () => Response.json({ error: { errors: [{ reason: 'quotaExceeded' }] } }, { status: 403 }));
  assert.equal((await s.read('@second', 60)).error, 'quota');
});

test('both themes, progress, fresh subscriber, and encrypted station data', async () => {
  const widget = (await import('data:text/javascript;base64,' + fs.readFileSync('widgets/youtube.js').toString('base64'))).default;
  assert.equal(widget.options.channel, '@your-channel');
  const pairing = crypto.randomBytes(32).toString('hex');
  const source = youtubeSource(id, key, pairing);
  const payload = Buffer.from(source.split(':')[1], 'hex');
  const secret = crypto.createHmac('sha256', pairing).update('timesgate:youtube:v1').digest();
  const decipher = crypto.createDecipheriv('aes-256-gcm', secret, payload.subarray(0, 12));
  decipher.setAAD(Buffer.from(id));
  decipher.setAuthTag(payload.subarray(-16));
  assert.equal(Buffer.concat([decipher.update(payload.subarray(12, -16)), decipher.final()]).toString(), key);
  for (const theme of widget.choices.theme) {
    const labels = [];
    let frames = 0;
    const g = new Proxy({
      fillText: text => labels.push(text),
      createLinearGradient: () => ({ addColorStop() {} }),
      stroke() { assert.equal(this.strokeStyle, '#00f0ff'); frames++; },
    }, { get: (o, k) => o[k] ?? (() => {}) });
    const ctx = { lang: 'de', locale: 'de-DE', font: 'Arial', now: new Date(), state: {},
      options: { ...widget.options, channel: '@sample', theme },
      youtube: async () => ({ source, title: 'Sample', count: 26, today: 1, gain: 1, at: Date.now() }) };
    await widget.draw(g, ctx);
    assert.ok(labels.includes('26') && labels.includes('ZIEL 50') && labels.includes('+1 heute'));
    const tpl = await widget.station(g, ctx);
    tpl.background(g);
    await widget.draw(g, { ...ctx, state: {}, youtube: async () => ({ error: 'key' }) });
    assert.equal(frames, theme === 'Cyberpunk' ? 3 : 0);
    assert.equal(tpl.sources[0].initial.subs, 26);
    assert.equal(JSON.stringify(tpl).includes(key), false);
  }
});
