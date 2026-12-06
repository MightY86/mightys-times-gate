// Trägt in ~/.claude/settings.json Hooks ein, die jedes Claude-Code-Ereignis an die
// Times-Gate-App melden (POST http://127.0.0.1:47800/claude). Mit --remove wieder entfernen.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const MARK = '127.0.0.1:47800/claude';
const COMMAND = `curl.exe -s -m 2 -X POST -H "Content-Type: application/json" --data-binary "@-" http://${MARK}`;
const EVENTS = ['SessionStart', 'UserPromptSubmit', 'PreToolUse', 'PostToolUse', 'Notification', 'Stop', 'SessionEnd'];

const file = path.join(os.homedir(), '.claude', 'settings.json');
const remove = process.argv.includes('--remove');

let settings = {};
if (fs.existsSync(file)) {
  settings = JSON.parse(fs.readFileSync(file, 'utf8'));
  fs.copyFileSync(file, file + '.timesgate-backup');
}
settings.hooks ??= {};

for (const event of EVENTS) {
  const groups = (settings.hooks[event] ?? []).filter(
    (g) => !(g.hooks ?? []).some((h) => String(h.command ?? '').includes(MARK)),
  );
  if (!remove) groups.push({ hooks: [{ type: 'command', command: COMMAND }] });
  if (groups.length) settings.hooks[event] = groups;
  else delete settings.hooks[event];
}
if (!Object.keys(settings.hooks).length) delete settings.hooks;

fs.mkdirSync(path.dirname(file), { recursive: true });
fs.writeFileSync(file, JSON.stringify(settings, null, 2) + '\n');
console.log(remove ? `Hooks entfernt aus ${file}` : `Hooks eingetragen in ${file} (Sicherung: settings.json.timesgate-backup)`);
console.log('Gilt für neu gestartete Claude-Sitzungen.');
