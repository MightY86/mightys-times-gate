// Legt neben electron.exe eine Kopie "MightY's Times Gate.exe" an, deren Beschreibung "MightY's Times Gate" lautet und die das Symbol assets/icon.ico trägt.
// Windows zeigt im Task-Manager (Autostart, Prozesse) die Beschreibung der Programmdatei – sonst stünde dort "Electron".
// Nach jedem "npm install", das Electron erneuert, erneut ausführen: npm run make-exe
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

// Symbol der Programmdatei durch assets/icon.ico ersetzen
const icon = ResEdit.Data.IconFile.from(fs.readFileSync(path.join(dist, '..', '..', '..', 'assets', 'icon.ico')));
const group = ResEdit.Resource.IconGroupEntry.fromEntries(res.entries)[0];
ResEdit.Resource.IconGroupEntry.replaceIconsForResource(res.entries, group.id, group.lang, icon.icons.map((i) => i.data));
res.outputResource(exe);
fs.writeFileSync(target, Buffer.from(exe.generate()));
console.log(target);
