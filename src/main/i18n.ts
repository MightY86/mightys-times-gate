// Texts of the main process that reach the user (tray menu, error messages shown in the window).
// {0}, {1} … are replaced by the arguments.

export type Lang = 'en' | 'de';

const TEXT = {
  en: {
    trayOpen: 'Open',
    trayAutostart: 'Start with Windows',
    trayQuit: 'Quit',
    trayHooks: 'Claude Code hooks',
    noLanIp: 'no own network address found',
    gifTooLarge: 'Animation too large ({0} MB, limit 3.8 MB) – reduce duration or frames/s',
    notFetched: 'The device did not download the animation (firewall?)',
    notInWidgets: 'File is not inside the widgets folder',
    light: 'Light: {0}',
    lightClaude: 'Claude {0}',
    lightFixed: 'fixed color',
    lightOff: 'off',
    lightNoDevice: 'no device yet',
    stationPc: 'PC mode – the station takes over when the app is not running',
    stationUnreachable: 'not reachable',
    stationUploading: 'uploading screen {0} …',
    thinking: 'thinking',
    reading: 'reading',
    coding: 'coding',
    waiting: 'waiting',
    done: 'done',
  },
  de: {
    trayOpen: 'Öffnen',
    trayAutostart: 'Mit Windows starten',
    trayQuit: 'Beenden',
    trayHooks: 'Claude-Code-Hooks',
    noLanIp: 'keine eigene Netzwerkadresse gefunden',
    gifTooLarge: 'Animation zu groß ({0} MB, Grenze 3,8 MB) – Dauer oder Bilder/s verringern',
    notFetched: 'Gerät hat die Animation nicht abgeholt (Firewall?)',
    notInWidgets: 'Datei liegt nicht im Widgets-Ordner',
    light: 'Licht: {0}',
    lightClaude: 'Claude {0}',
    lightFixed: 'feste Farbe',
    lightOff: 'aus',
    lightNoDevice: 'noch kein Gerät',
    stationPc: 'PC-Modus – die Station übernimmt, wenn die App nicht läuft',
    stationUnreachable: 'nicht erreichbar',
    stationUploading: 'lade Screen {0} hoch …',
    thinking: 'denkt',
    reading: 'liest',
    coding: 'codet',
    waiting: 'wartet',
    done: 'fertig',
  },
} satisfies Record<Lang, Record<string, string>>;

export type TextKey = keyof typeof TEXT.en;

export function text(lang: Lang | undefined, key: TextKey, ...args: (string | number)[]): string {
  const s: string = TEXT[lang === 'de' ? 'de' : 'en'][key];
  return s.replace(/\{(\d+)\}/g, (_, i) => String(args[Number(i)] ?? ''));
}
