// Adds hooks to ~/.claude/settings.json that report every Claude Code event to the
// Times Gate app (POST http://127.0.0.1:47800/claude). Remove them again with --remove.
// Same as "Claude Code hooks" in the tray menu; needs a build (npm run build).
const { setHooks, SETTINGS_FILE } = require('../dist/main/hooks.js');

const remove = process.argv.includes('--remove');
setHooks(!remove);
console.log(remove ? `Hooks removed from ${SETTINGS_FILE}` : `Hooks added to ${SETTINGS_FILE} (backup: settings.json.timesgate-backup)`);
console.log('Applies to newly started Claude sessions.');
