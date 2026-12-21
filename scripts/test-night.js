// Run with node --test scripts/test-night.js after npm run build.
const test = require('node:test');
const assert = require('node:assert/strict');
const { NightController, defaultNight } = require('../dist/main/night');

test('night mode retries failed commands and corrects a wake-up after station takeover', async t => {
  const start = new Date(2026, 11, 21, 23, 30).getTime();
  t.mock.timers.enable({ apis: ['Date'], now: start });
  t.mock.method(global, 'setInterval', () => {});
  const cfg = { night: { ...defaultNight(), enabled: true }, brightness: 70 };
  const commands = [];
  let power = 1;
  const device = {
    ip: 'mock',
    async setScreen(on) {
      commands.push(on);
      if (commands.length === 1) throw new Error('simulated timeout');
      power = Number(on);
    },
    async ping() { commands.push('ping'); return { OnOff: power }; },
    async setBrightness(level) { commands.push(level); },
  };
  const controller = new NightController(() => device, () => cfg, () => {});
  await controller.update();
  assert.equal(controller.dark, false);
  await controller.update();
  assert.equal(controller.dark, true);
  t.mock.timers.tick(15000);
  await controller.update();
  power = 1;
  t.mock.timers.tick(15000);
  await controller.update();
  assert.deepEqual(commands, [false, false, 'ping']);
  t.mock.timers.tick(45000);
  await controller.update();
  assert.equal(power, 0);
  assert.deepEqual(commands.slice(-2), ['ping', false]);
  t.mock.timers.tick(8 * 3600000);
  await controller.update();
  assert.equal(controller.dark, false);
  assert.deepEqual(commands.slice(-2), [true, 70]);
});
