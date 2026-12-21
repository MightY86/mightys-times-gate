// Run after npm run build. No personal settings or physical device needed.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { once } = require('node:events');
const { exec } = require('node:child_process');
const { hookSettings } = require('../dist/main/hooks');
const { AgentStatusTracker, listenForHooks } = require('../dist/main/claudeStatus');
const { claudeMood, defaultLight, LightController } = require('../dist/main/light');

test('Codex hooks coexist with Claude and other user hooks', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'timesgate-test-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'hooks.json');
  const original = { description: 'keep', hooks: { Stop: [{ hooks: [{ type: 'command', command: 'echo existing' }] }] } };
  fs.writeFileSync(file, JSON.stringify(original));
  const claude = new AgentStatusTracker(() => {});
  const codex = new AgentStatusTracker(() => {}, () => 'de');
  const server = listenForHooks(0, claude, codex);
  t.after(() => server.close());
  await once(server, 'listening');
  const port = server.address().port;
  const hooks = hookSettings('codex', port, file);
  hooks.set(true);
  assert.deepEqual(JSON.parse(fs.readFileSync(file + '.timesgate-backup')), original);
  hooks.set(true);
  assert.ok(hooks.installed());
  const groups = JSON.parse(fs.readFileSync(file)).hooks;
  assert.equal(groups.Stop.length, 2);
  for (const entries of Object.values(groups)) {
    assert.equal(entries.at(-1).hooks[0].statusMessage, "MightY's Times Gate");
  }

  async function send(hook_event_name, fields = {}, agent = 'codex') {
    const body = JSON.stringify({ session_id: 'same', cwd: '/projects/Grün', hook_event_name, ...fields });
    if (agent === 'codex' && process.platform === 'win32') {
      const command = groups[hook_event_name].at(-1).hooks[0].command;
      await new Promise((resolve, reject) => {
        exec(command, { windowsHide: true }, err => err ? reject(err) : resolve()).stdin.end(body);
      });
    } else {
      const res = await fetch('http://127.0.0.1:' + port + '/' + agent, { method: 'POST', body });
      assert.equal(res.status, 204);
    }
  }
  await send('UserPromptSubmit', {}, 'claude');
  await send('SessionStart');
  await send('UserPromptSubmit');
  assert.equal(codex.status.project, 'Grün');
  assert.equal(claudeMood(codex.status, 120), 'thinking');
  await send('PreToolUse', { tool_name: 'update_plan', tool_input: { plan: [{ step: 'Tests', status: 'in_progress' }] } });
  assert.equal(codex.status.step, 'Tests');
  await send('PreToolUse', { tool_name: 'Bash', tool_input: { command: 'rg secret' } });
  assert.equal(claudeMood(codex.status, 120), 'reading');
  assert.doesNotMatch(codex.status.activity, /secret/);
  await send('PreToolUse', { tool_name: 'apply_patch', tool_input: { patch: '*** Update File: src/app.ts' } });
  assert.equal(codex.status.activity, 'Bearbeite app.ts');
  assert.equal(claudeMood(codex.status, 120), 'coding');
  for (const id of ['claude-npc', 'claude-npc-pixel', 'claude-status']) {
    const src = fs.readFileSync(path.join(__dirname, '../widgets', id + '.js'));
    const widget = (await import('data:text/javascript;base64,' + src.toString('base64'))).default;
    const ctx = { now: new Date(), claude: claude.status, codex: codex.status, options: { ...widget.options } };
    assert.equal(ctx.options.agent, 'Claude');
    if (widget.state) assert.equal(widget.state(ctx), 'thinking');
    ctx.options.agent = 'Codex';
    if (widget.state) assert.equal(widget.state(ctx), 'coding');
    else {
      const lines = [];
      ctx.options.theme = 'Simple';
      ctx.wrap = text => [text];
      widget.draw({ fillRect() {}, fillText(text) { lines.push(text); } }, ctx);
      assert.ok(lines.includes('Bearbeite app.ts'));
    }
  }
  // A legacy configuration follows Claude. Switching sources selects the other status.
  const config = { ...defaultLight(), followClaude: true };
  const sent = [];
  const device = { ip: 'mock', getRGBInfo: async () => ({}), setRGBInfo: async body => sent.push(body.Color) };
  const interval = t.mock.method(global, 'setInterval', () => {});
  const light = new LightController(() => device, () => config, () => {}, (key, ...args) => args.join(' '));
  interval.mock.restore();
  light.setAgent('Claude', claude.status);
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(sent, [config.colors.thinking]);
  light.setAgent('Codex', codex.status);
  assert.equal(sent.length, 1);
  config.agent = 'Codex';
  const time = t.mock.method(Date, 'now', () => codex.status.updatedAt + 3000);
  await light.update();
  time.mock.restore();
  assert.deepEqual(sent, [config.colors.thinking, config.colors.coding]);
  assert.match(light.status, /Codex/);
  await send('PermissionRequest');
  assert.equal(codex.status.state, 'waiting');
  await send('PostToolUse');
  assert.equal(codex.status.state, 'working');
  assert.notEqual(codex.status.activity, 'Wartet auf dich');
  await send('Stop');
  assert.equal(codex.status.state, 'done');
  await send('Interrupt');
  assert.equal(codex.status.state, 'idle');
  await send('SessionEnd');
  assert.equal(codex.status.sessions, 0);
  assert.equal(claude.status.state, 'working');
  hooks.set(false);
  assert.deepEqual(JSON.parse(fs.readFileSync(file)), original);
});
