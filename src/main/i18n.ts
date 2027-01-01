// Texts of the main process that reach the user (tray menu, error messages shown in the window).
// {0}, {1} … are replaced by the arguments.

export type Lang = 'en' | 'de';

const TEXT = {
  en: {
    trayOpen: 'Open',
    rebootConfirm: 'Restart the Times Gate at {0}?',
    rebootDetail: 'The five displays will briefly go offline. The app will pause uploads and resend the widgets when the device responds if Send live is enabled.',
    rebootStart: 'Restart Times Gate',
    otaConfirm: 'Update {0} from {1} to {2} over WiFi? Keep the station powered until it restarts.',
    otaCancel: 'Cancel',
    otaStart: 'Update firmware',
    trayAutostart: 'Start with Windows',
    trayQuit: 'Quit',
    trayHooks: 'Claude Code hooks',
    trayCodexHooks: 'Codex hooks',
    codexReview: 'Review and trust the Times Gate hooks in Codex (/hooks in the CLI), then start a new local session.',
    noLanIp: 'no own network address found',
    gifTooLarge: 'Animation too large ({0} MB, limit 3.8 MB) – reduce duration or frames/s',
    notFetched: 'The device did not download the animation (firewall?)',
    notInWidgets: 'File is not inside the widgets folder',
    light: 'Light: {0}',
    lightAgent: '{0} {1}',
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
    rebootConfirm: 'Times Gate unter {0} neu starten?',
    rebootDetail: 'Die fünf Displays gehen kurz aus. Die App pausiert die Übertragung und sendet die Widgets erneut, sobald das Gerät antwortet und „Live senden“ aktiv ist.',
    rebootStart: 'Times Gate neu starten',
    otaConfirm: '{0} per WLAN von {1} auf {2} aktualisieren? Lass die Station bis zum Neustart am Strom.',
    otaCancel: 'Abbrechen',
    otaStart: 'Firmware aktualisieren',
    trayAutostart: 'Mit Windows starten',
    trayQuit: 'Beenden',
    trayHooks: 'Claude-Code-Hooks',
    trayCodexHooks: 'Codex-Hooks',
    codexReview: 'Prüfe und bestätige die Times-Gate-Hooks in Codex (/hooks in der CLI). Starte danach eine neue lokale Sitzung.',
    noLanIp: 'keine eigene Netzwerkadresse gefunden',
    gifTooLarge: 'Animation zu groß ({0} MB, Grenze 3,8 MB) – Dauer oder Bilder/s verringern',
    notFetched: 'Gerät hat die Animation nicht abgeholt (Firewall?)',
    notInWidgets: 'Datei liegt nicht im Widgets-Ordner',
    light: 'Licht: {0}',
    lightAgent: '{0} {1}',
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
