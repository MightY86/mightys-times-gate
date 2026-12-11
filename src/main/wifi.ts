/**
 * WiFi networks saved in Windows, so the station installer can take over a network and its password from this PC.
 * Uses `netsh wlan export profile` (XML, the same in every Windows language). The names need no rights; Windows
 * hands out a password in clear text only to an elevated process, so for that Windows asks (UAC) first.
 */
import { execFile } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

function run(file: string, args: string[], env?: NodeJS.ProcessEnv): Promise<string> {
  return new Promise((resolve) => {
    execFile(file, args, { windowsHide: true, timeout: 60000, env: { ...process.env, ...env } }, (_err, stdout) =>
      resolve(String(stdout ?? '')));
  });
}

interface Profile { ssid: string; key?: string; protectedKey: boolean; open: boolean }

/** Exports the profiles into a private temporary folder, reads them and deletes the folder again. */
async function exportProfiles(withKey: boolean, ssid?: string, elevated = false): Promise<Profile[]> {
  if (process.platform !== 'win32') return [];
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tg-wifi-'));
  try {
    const args = ['wlan', 'export', 'profile'];
    if (ssid) args.push(`name=${ssid}`);
    if (withKey) args.push('key=clear');
    args.push(`folder=${dir}`);
    if (elevated) {
      // Name and folder go in as environment variables, so nothing in them is read as PowerShell code
      const script =
        "$a = @('wlan','export','profile', ('name=\"' + $env:TG_SSID + '\"'), 'key=clear', ('folder=\"' + $env:TG_DIR + '\"'));" +
        "try { Start-Process netsh -ArgumentList $a -Verb RunAs -WindowStyle Hidden -Wait -ErrorAction Stop } catch { exit 1 }";
      await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { TG_SSID: ssid ?? '', TG_DIR: dir });
    } else {
      await run('netsh.exe', args);
    }
    const out: Profile[] = [];
    for (const f of fs.readdirSync(dir)) {
      const xml = fs.readFileSync(path.join(dir, f), 'utf8');
      const name = /<SSID>[\s\S]*?<name>([\s\S]*?)<\/name>/.exec(xml)?.[1];
      if (!name) continue;
      const key = /<keyMaterial>([\s\S]*?)<\/keyMaterial>/.exec(xml)?.[1];
      out.push({
        ssid: decodeXml(name),
        key: key !== undefined ? decodeXml(key) : undefined,
        protectedKey: /<protected>true<\/protected>/.test(xml),
        open: /<authentication>open<\/authentication>/.test(xml) && /<encryption>none<\/encryption>/.test(xml),
      });
    }
    return out;
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

function decodeXml(s: string): string {
  return s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
}

/** The network the PC is in right now (empty when it is on a cable or Windows withholds the name) and all saved networks. */
export async function pcNetworks(): Promise<{ current: string; saved: string[] }> {
  if (process.platform !== 'win32') return { current: '', saved: [] };
  const [iface, profiles] = await Promise.all([run('netsh.exe', ['wlan', 'show', 'interfaces']), exportProfiles(false)]);
  // "SSID" is the same word in every Windows language ("BSSID" is a separate line)
  const current = /^\s*SSID\s*:\s*(.+?)\s*$/m.exec(iface)?.[1] ?? '';
  return { current, saved: [...new Set(profiles.map((p) => p.ssid))] };
}

/** Password of a network saved on this PC. Asks Windows for administrator rights when needed. */
export async function pcPassword(ssid: string): Promise<{ pass?: string; error?: 'unknown' | 'denied' }> {
  let p = (await exportProfiles(true, ssid)).find((x) => x.ssid === ssid);
  if (!p) return { error: 'unknown' };
  if (p.open) return { pass: '' };
  if (p.key === undefined || p.protectedKey) {
    p = (await exportProfiles(true, ssid, true)).find((x) => x.ssid === ssid);
    if (!p || p.key === undefined || p.protectedKey) return { error: 'denied' };
  }
  return { pass: p.key };
}
