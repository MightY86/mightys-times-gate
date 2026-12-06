// Creates a copy "MightY's Times Gate.exe" next to electron.exe whose description is "MightY's Times Gate" and which carries the icon assets/icon.ico.
// Windows shows the executable's description in Task Manager (Startup, Processes) – otherwise it would say "Electron".
// Run again after every "npm install" that updates Electron: npm run make-exe
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as ResEdit from 'resedit';

const dist = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'node_modules', 'electron', 'dist');
const source = path.join(dist, 'electron.exe');
const NAME = "MightY's Times Gate";
const target = path.join(dist, `${NAME}.exe`);

const exe = ResEdit.NtExecutable.from(fs.readFileSync(source), { ignoreCert: true });
const res = ResEdit.NtExecutableResource.from(exe);
const info = ResEdit.Resource.VersionInfo.fromEntries(res.entries)[0];
for (const lang of info.getAvailableLanguages()) {
  info.setStringValues(lang, {
    FileDescription: NAME,
    ProductName: NAME,
    InternalName: NAME,
    OriginalFilename: `${NAME}.exe`,
  });
}
info.outputToResourceEntries(res.entries);

// Replace the executable's icon with assets/icon.ico
const icon = ResEdit.Data.IconFile.from(fs.readFileSync(path.join(dist, '..', '..', '..', 'assets', 'icon.ico')));
const group = ResEdit.Resource.IconGroupEntry.fromEntries(res.entries)[0];
ResEdit.Resource.IconGroupEntry.replaceIconsForResource(res.entries, group.id, group.lang, icon.icons.map((i) => i.data));
res.outputResource(exe);
fs.writeFileSync(target, Buffer.from(exe.generate()));
console.log(target);
