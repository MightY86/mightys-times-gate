// Simulated device only. Never send a restart command to the LAN from the tests.
const test = require('node:test');
const assert = require('node:assert/strict');
const { Divoom } = require('../dist/main/divoom');

function setup(t, respond) {
  let time = 0;
  const calls = [];
  t.mock.method(Date, 'now', () => time);
  t.mock.method(global, 'setTimeout', (fn, delay) => {
    time += delay;
    queueMicrotask(fn);
  });
  t.mock.method(global, 'fetch', async (_, init) => {
    const { Command } = JSON.parse(init.body);
    calls.push({ command: Command, time });
    return Response.json(respond(Command, calls.length));
  });
  return { gate: new Divoom('mock'), calls, advance: ms => { time += ms; } };
}

test('three recent API timeouts schedule one restart behind the failed upload', async t => {
  const { gate, calls, advance } = setup(t, (_, n) => {
    if (n === 1 || n === 3 || n === 5) return { ReturnCode: 1, ReturnMessage: 'command timeout' };
    if (n === 2) throw new DOMException('timeout', 'TimeoutError');
    return { ReturnCode: 0, OnOff: 1 };
  });
  let reboot;
  t.mock.method(Divoom, 'autoRestartEnabled', () => true);
  const burst = t.mock.method(Divoom, 'onTimeoutBurst', device => { reboot = device.reboot(() => {}); });
  await assert.rejects(gate.sendFrame(1, 'test'));
  advance(121000);
  await assert.rejects(gate.sendFrame(1, 'test'));
  await assert.rejects(gate.ping());
  await gate.ping();
  assert.equal(burst.mock.callCount(), 0);
  await assert.rejects(gate.sendFrame(1, 'test'));
  assert.equal(await reboot, 'accepted');
  assert.equal(burst.mock.callCount(), 1);
  assert.equal(calls.filter(c => c.command === 'Device/SysReboot').length, 1);
});

test('no restart loop during recovery, cooldown or until a successful upload', async t => {
  let healthy = false;
  const { gate, advance } = setup(t, () => healthy ? { ReturnCode: 0, OnOff: 1 }
    : { ReturnCode: 1, ReturnMessage: 'command timeout' });
  t.mock.method(Divoom, 'autoRestartEnabled', () => true);
  const burst = t.mock.method(Divoom, 'onTimeoutBurst', () => {});
  const failThree = async () => { for (let i = 0; i < 3; i++) await assert.rejects(gate.ping()); };
  assert.equal(await gate.reboot(() => {}), 'offline');
  advance(901000);
  await failThree();
  healthy = true;
  await gate.sendFrame(0, 'test');
  await gate.reboot(() => {});
  await gate.sendFrame(0, 'test');
  healthy = false;
  await failThree();
  assert.equal(burst.mock.callCount(), 0);
  advance(901000);
  await failThree();
  assert.equal(burst.mock.callCount(), 1);
});

test('disabled recovery, unrelated errors and cancelled queued restart never reboot', async t => {
  let enabled = false;
  const { gate, calls } = setup(t, () => ({ ReturnCode: 1, ReturnMessage: enabled ? 'Rejected' : 'command timeout' }));
  t.mock.method(Divoom, 'autoRestartEnabled', () => enabled);
  const burst = t.mock.method(Divoom, 'onTimeoutBurst', () => {});
  for (const active of [false, true]) {
    enabled = active;
    for (let i = 0; i < 3; i++) await assert.rejects(gate.ping());
  }
  assert.equal(await gate.reboot(() => {}, () => false), 'cancel');
  assert.equal(burst.mock.callCount(), 0);
  assert.equal(calls.length, 6);
});

test('one reboot, disconnected socket, two consecutive replies before queued images', async t => {
  const { gate, calls } = setup(t, (cmd, n) => {
    if (n === 1 || n === 3) throw Error('connection lost');
    return { ReturnCode: 0, OnOff: 1 };
  });
  const stages = [];
  const reboot = gate.reboot(step => stages.push(step));
  const image = gate.sendFrame(0, 'test');
  assert.equal(await reboot, 'reachable');
  await image;
  assert.deepEqual(stages, ['sending', 'waiting', 'settling']);
  assert.equal(calls.at(-2).time - calls.at(-3).time, 15000);
  assert.deepEqual(calls.map(c => c.command), [
    'Device/SysReboot', ...Array(5).fill('Channel/GetOnOffScreen'), 'Draw/SendHttpGif',
  ]);
});

test('a failed final check requires another stable connection and display delay', async t => {
  const { gate, calls } = setup(t, (_, n) => {
    if (n === 2 || n === 5) throw Error('connection lost');
    return { ReturnCode: 0, OnOff: 1 };
  });
  const stages = [];
  assert.equal(await gate.reboot(step => stages.push(step)), 'accepted');
  assert.deepEqual(stages, ['sending', 'waiting', 'settling', 'waiting', 'settling']);
  assert.equal(calls.at(-1).time - calls.at(-2).time, 15000);
});

test('a positive reply with no interruption still leaves time to boot', async t => {
  const { gate, calls } = setup(t, () => ({ ReturnCode: 0, OnOff: 0 }));
  assert.equal(await gate.reboot(() => {}), 'accepted');
  assert.ok(calls.at(-1).time >= 15000);
});

test('explicit rejection stops the operation without retrying', async t => {
  const { gate, calls } = setup(t, () => ({ ReturnCode: 1, ReturnMessage: 'Rejected' }));
  await assert.rejects(gate.reboot(() => {}), /Rejected/);
  assert.equal(calls.length, 1);
});

test('failure to reconnect releases the queue and requires a fresh check', async t => {
  let online = false;
  const { gate, calls } = setup(t, () => online ? { ReturnCode: 0, OnOff: 1 }
    : { ReturnCode: 1, ReturnMessage: 'command timeout' });
  assert.equal(await gate.reboot(() => {}), 'offline');
  assert.equal(calls.filter(c => c.command === 'Device/SysReboot').length, 1);
  assert.ok(calls.at(-1).time <= 90000);
  online = true;
  await gate.sendFrame(3, 'latest');
  assert.deepEqual(calls.slice(-2).map(c => c.command), ['Channel/GetOnOffScreen', 'Draw/SendHttpGif']);
});
