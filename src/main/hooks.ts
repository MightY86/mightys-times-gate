// Claude Code hooks in ~/.claude/settings.json that report every event to the app
// (POST http://127.0.0.1:47800/claude). Used by the tray menu and by scripts/install-hooks.js.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const MARK = '127.0.0.1:47800/claude';
const COMMAND = `curl.exe -s -m 2 -X POST -H "Content-Type: application/json" --data-binary "@-" http://${MARK}`;
const EVENTS = ['SessionStart', 'UserPromptSubmit', 'PreToolUse', 'PostToolUse', 'Notification', 'Stop', 'SessionEnd'];

export const SETTINGS_FILE = path.join(os.homedir(), '.claude', 'settings.json');

const isOurs = (group: any) => (group.hooks ?? []).some((h: any) => String(h.command ?? '').includes(MARK));

function readSettings(): any {
  return fs.existsSync(SETTINGS_FILE) ? JSON.parse(fs.readFileSync(SETTINGS_FILE, 'utf8')) : {};
}

export function hooksInstalled(): boolean {
  try {
    const hooks = readSettings().hooks ?? {};
    return EVENTS.every((e) => (hooks[e] ?? []).some(isOurs));
  } catch {
    return false;
  }
}

/** Adds (on = true) or removes the hooks; a backup of settings.json is stored next to it. */
export function setHooks(on: boolean): void {
  const settings = readSettings();
  if (fs.existsSync(SETTINGS_FILE)) fs.copyFileSync(SETTINGS_FILE, SETTINGS_FILE + '.timesgate-backup');
  settings.hooks ??= {};
  for (const event of EVENTS) {
    const groups = (settings.hooks[event] ?? []).filter((g: any) => !isOurs(g));
    if (on) groups.push({ hooks: [{ type: 'command', command: COMMAND }] });
    if (groups.length) settings.hooks[event] = groups;
    else delete settings.hooks[event];
  }
  if (!Object.keys(settings.hooks).length) delete settings.hooks;
  fs.mkdirSync(path.dirname(SETTINGS_FILE), { recursive: true });
  fs.writeFileSync(SETTINGS_FILE, JSON.stringify(settings, null, 2) + '\n');
}
