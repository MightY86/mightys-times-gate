import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const SETTINGS_FILE = path.join(os.homedir(), '.claude', 'settings.json');
export const CODEX_FILE = path.join(process.env.CODEX_HOME || path.join(os.homedir(), '.codex'), 'hooks.json');
const common = ['SessionStart', 'UserPromptSubmit', 'PreToolUse', 'PostToolUse', 'Stop', 'SessionEnd'];

export function hookSettings(agent: 'claude' | 'codex', port = 47800, file = agent === 'claude' ? SETTINGS_FILE : CODEX_FILE) {
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid hook port');
  const events = agent === 'claude' ? [...common, 'Notification'] : [...common, 'PermissionRequest', 'Interrupt'];
  const url = 'http://127.0.0.1:' + port + '/' + agent;
  const command = agent === 'claude'
    ? 'curl.exe -s -m 2 -X POST -H "Content-Type: application/json" --data-binary "@-" ' + url
    : 'curl.exe -q --noproxy "*" -s -m 1 -o NUL -H "Content-Type: application/json" --data-binary "@-" ' + url;
  const ours = (h: any) => h.command === command;
  const read = () => fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : {};

  function installed(): boolean {
    try {
      const hooks = read().hooks;
      return events.every(e => hooks?.[e]?.some((g: any) => g.hooks.some(ours)));
    } catch {
      return false;
    }
  }

  function set(on: boolean): void {
    if (!on && !fs.existsSync(file)) return;
    const settings = read();
    if (!settings || typeof settings !== 'object' || Array.isArray(settings)) throw new Error('Invalid settings: ' + file);
    settings.hooks ??= {};
    if (typeof settings.hooks !== 'object' || Array.isArray(settings.hooks)) throw new Error('Invalid hooks: ' + file);
    for (const event of events) {
      const groups = (settings.hooks[event] ?? []).flatMap((g: any) => {
        if (!g.hooks.some(ours)) return [g];
        const hooks = g.hooks.filter((h: any) => !ours(h));
        return hooks.length ? [{ ...g, hooks }] : [];
      });
      if (on) {
        const handler = agent === 'codex'
          ? { type: 'command', command, statusMessage: "MightY's Times Gate" }
          : { type: 'command', command };
        groups.push({ hooks: [handler] });
      }
      if (groups.length) settings.hooks[event] = groups;
      else delete settings.hooks[event];
    }
    if (!Object.keys(settings.hooks).length) delete settings.hooks;
    if (fs.existsSync(file)) fs.copyFileSync(file, file + '.timesgate-backup');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(settings, null, 2) + '\n');
  }

  return { installed, set };
}
