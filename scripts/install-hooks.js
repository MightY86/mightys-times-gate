// Same user-level hooks as the tray menu. Build before running.
const { hookSettings, SETTINGS_FILE, CODEX_FILE } = require('../dist/main/hooks.js');
const codex = process.argv.includes('--codex');
const remove = process.argv.includes('--remove');
hookSettings(codex ? 'codex' : 'claude').set(!remove);
console.log(remove ? 'Hooks removed from' : 'Hooks added to', codex ? CODEX_FILE : SETTINGS_FILE);
if (codex && !remove) console.log('Review and trust Times Gate hooks with /hooks in the Codex CLI.');
console.log('Applies to new sessions.');
