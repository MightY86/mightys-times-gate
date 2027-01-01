# MightY's Times Gate

[English](README.md) | **Deutsch**

Desktop-App (Electron + TypeScript) für die **Divoom Times Gate 2**: Jeder der fünf 128×128-Screens bekommt ein Widget –
Uhr, Systemauslastung, Temperaturen, Git-Status, Feedreader, Website-Status, GIFs, Videos oder ein eigenes, in wenigen Zeilen
geschriebenes Widget. Dazu kommen die Steuerung des Umgebungslichts und eine Anzeige dessen, was
[Claude Code](https://claude.com/claude-code) und [Codex](#codex-anbindung) gerade tun.

![MightY's Times Gate: Vorschau der fünf Screens mit Claude-Status, Claude-NPC, Feedreader, Uhr und Git-Repo](docs/screenshot.png)

![Die Divoom Times Gate 2 mit denselben fünf Widgets](docs/device.jpg)

## Inhalt

- [Funktionen](#funktionen)
- [Voraussetzungen](#voraussetzungen)
- [Installation und Start](#installation-und-start)
- [Bedienung](#bedienung)
- [Mitgelieferte Widgets](#mitgelieferte-widgets)
- [Eigene Widgets schreiben](#eigene-widgets-schreiben)
- [Claude-Code-Anbindung](#claude-code-anbindung)
- [Codex-Anbindung](#codex-anbindung)
- [Umgebungslicht](#umgebungslicht)
- [Nachtmodus](#nachtmodus)
- [ESP32-Station (optional)](#esp32-station-optional)
- [Autostart](#autostart)
- [Geräte-API (Times Gate 2)](#geräte-api-times-gate-2)
- [Projektstruktur](#projektstruktur)
- [Lizenz](#lizenz)

## Funktionen

- Vorschau aller fünf Screens in der App, Widget und Schriftart pro Screen wählbar
- Oberfläche und Widgets auf Englisch oder Deutsch
- Widgets als einfache JavaScript-Dateien, die beim Speichern sofort neu geladen werden
- Standbilder **und** Animationen: Animationen werden als GIF erzeugt und vom Gerät selbst abgespielt
- Es wird nur gesendet, wenn sich das Bild tatsächlich ändert
- GIF- und Video-Dateien (Ausschnitt per Maus wählbar, Videos auch über zwei Screens)
- Umgebungslicht: Farbe, Helligkeit, Effekt – auf Wunsch passend zum Claude- oder Codex-Status
- Nachtmodus mit Zeiträumen pro Wochentag: Screens aus oder gedimmt, Licht aus
- Läuft im Infobereich weiter, optional mit Windows-Autostart
- Optionale ESP32-Station, die die Screens weiter beliefert, während der PC aus ist – Uhr, Feed, GitHub-Repo und Website-Status bleiben live

## Voraussetzungen

- Windows 10/11 (Autostart, Temperaturen und Programmdatei sind auf Windows ausgelegt)
- Divoom Times Gate 2 im selben Netzwerk (entwickelt und getestet mit Version 2; die erste Times Gate wurde nicht ausprobiert)
- Für Animationen: Die Windows-Firewall muss eingehende Verbindungen zur App erlauben (das Gerät holt die GIFs von der App ab)
- Optional: NVIDIA-Grafikkarte (`nvidia-smi`) für die GPU-Temperatur,
  [LibreHardwareMonitor](https://github.com/LibreHardwareMonitor/LibreHardwareMonitor) für die echte CPU-Kerntemperatur

## Installation und Start

### Installer

`MightYs-Times-Gate-Setup-<version>.exe` aus dem
[neuesten Release](https://github.com/MightY86/mightys-times-gate/releases/latest) herunterladen und ausführen. Er
installiert für den aktuellen Benutzer, Administratorrechte sind nicht nötig.

Der Installer ist nicht signiert, daher kann Windows SmartScreen beim ersten Start warnen: **Weitere Informationen** →
**Trotzdem ausführen**.

Die installierte App legt Einstellungen und Widgets in `%APPDATA%\MightY's Times Gate` ab (`config.json`, `widgets\`).
Die mitgelieferten Widgets werden beim ersten Start dorthin kopiert; selbst geänderte Widgets überschreiben Updates nicht.

### Aus dem Quellcode

Benötigt [Node.js](https://nodejs.org/) 20 oder neuer.

```powershell
npm install
npm start
```

`npm start` baut das Projekt und startet die App. Einstellungen und Widgets liegen dann im Projektordner. Optional:

```powershell
npm run make-exe
```

legt eine Programmdatei „MightY's Times Gate.exe“ mit eigenem Symbol an, damit die App im Task-Manager nicht
„Electron“ heißt. Nach einem `npm install`, das Electron aktualisiert, den Befehl wiederholen.

`npm run dist` baut den Installer nach `release\`. Ein gepushter Tag wie `v0.1.0` (passend zur Version in
`package.json`) lässt GitHub Actions ihn bauen und an ein Release hängen.

## Bedienung

1. Oben die IP-Adresse der Times Gate eintragen oder **Suchen** klicken: Die App fragt jede Adresse im lokalen Netz auf Port 9000 ab und zusätzlich den Divoom-Dienst; bei mehreren Geräten erscheint eine Auswahl. Beim ersten Start sucht sie von selbst.
2. Unter jedem Screen ein Widget wählen; seine Einstellungen erscheinen darunter.
3. **Sprache** stellt Oberfläche und Widgets auf Englisch oder Deutsch um (voreingestellt ist Englisch).
4. **Live senden** schickt die Inhalte ans Gerät, **Alle Screens senden** überträgt alles erneut
   (z. B. nachdem am Gerät selbst etwas umgestellt wurde).
5. **Licht …**, **Nacht …** und **Station …** öffnen die Einstellungen, die man selten ändert:
   [Umgebungslicht](#umgebungslicht), [Nachtmodus](#nachtmodus) und die [ESP32-Station](#esp32-station-optional).
   Ihr Zustand steht unten rechts.
6. **Neustart …** startet nach Bestätigung das Times Gate neu. Die App pausiert die Bildübertragung
   und wartet auf zwei erfolgreiche Statusabfragen in Folge. Sie lässt den Displays 15 Sekunden
   zum Laden und prüft die Verbindung erneut. Bei aktivem **Live senden** schickt sie
   anschließend die aktuellen Widgets erneut.
7. **Auto-Neustart** in der Fußleiste ist standardmäßig aktiv. Drei Timeouts der lokalen
   Times-Gate-API innerhalb von zwei Minuten lösen bei aktivem **Live senden** außerhalb
   des Nachtmodus einen Neustartversuch aus. Nach jedem Versuch wartet die App mindestens
   15 Minuten und verlangt eine erfolgreiche Widget-Übertragung, bevor sie erneut automatisch
   neu starten kann. Diese Sperre gilt für die aktuelle Geräteverbindung. Wenn das Gerät
   keine Befehle mehr annimmt, kann auch der Neustart fehlschlagen.

Schließen oder Minimieren legt die App in den Infobereich (rechts unten); beendet wird sie über **Beenden** im Menü des Symbols.
Die Einstellungen liegen in `config.json` (installierte App: in `%APPDATA%\MightY's Times Gate`, aus dem Quellcode: im Projektordner).

## Mitgelieferte Widgets

### Uhr

<img align="right" width="128" src="docs/widgets/clock-simple.png" alt="Uhr, Simple"> <img align="right" width="128" src="docs/widgets/clock-cyberpunk.png" alt="Uhr, Cyberpunk">

Uhrzeit, Datum und Kalenderwoche (Cyberpunk: der Balken zeigt den Fortschritt der Stunde); Farbe wählbar (Simple). 24- oder 12-Stunden-Anzeige (AM/PM). Datumsformat *Auto* (folgt der App-Sprache), `DD.MM.YYYY`, `MM/DD/YYYY`, `DD/MM/YYYY`, `YYYY-MM-DD`, `D MMM YYYY` oder `MMM D, YYYY`.

Themes *Cyberpunk* (links) und *Simple* (rechts).

<br clear="right">

### System

<img align="right" width="128" src="docs/widgets/system-simple.png" alt="System, Simple"> <img align="right" width="128" src="docs/widgets/system-cyberpunk.png" alt="System, Cyberpunk">

CPU- und RAM-Auslastung.

Themes *Cyberpunk* (links) und *Simple* (rechts).

<br clear="right">

### Temperatur

<img align="right" width="128" src="docs/widgets/temperature-simple.png" alt="Temperatur, Simple"> <img align="right" width="128" src="docs/widgets/temperature-cyberpunk.png" alt="Temperatur, Cyberpunk">

CPU- und GPU-Temperatur, GPU-Lüfter und -Leistung; Warnfarben ab einstellbaren Grenzwerten.

Themes *Cyberpunk* (links) und *Simple* (rechts).

<br clear="right">

### System + Temperatur

<img align="right" width="128" src="docs/widgets/system-temperature-simple.png" alt="System + Temperatur, Simple"> <img align="right" width="128" src="docs/widgets/system-temperature-cyberpunk.png" alt="System + Temperatur, Cyberpunk">

RAM, CPU, CPU-°C und GPU-°C als senkrechte Balken.

Themes *Cyberpunk* (links) und *Simple* (rechts).

<br clear="right">

### Git-Repo

<img align="right" width="128" src="docs/widgets/git-repo-simple.png" alt="Git-Repo, Simple"> <img align="right" width="128" src="docs/widgets/git-repo-cyberpunk.png" alt="Git-Repo, Cyberpunk">

Ein lokales Repository: Name, Besitzer, letzter Commit und sein Alter, ausgehende, eingehende und nicht committete Änderungen. Holt in einstellbarem Abstand vom Remote ab. Die Statuslampe (Cyberpunk) bzw. der Kopfbalken (Simple) wird grün, wenn alles gepusht und committet ist.

Live auf der [ESP32-Station](#esp32-station-optional) (nur für Repos auf GitHub): Die Station fragt GitHub alle 10 Minuten nach dem letzten Commit des Branches und dem Ergebnis des letzten Actions-Laufs, den die Fußzeile statt der lokalen Änderungen zeigt. GitHub erlaubt ohne Anmeldung 60 solcher Abrufe pro Stunde.

Themes *Cyberpunk* (links) und *Simple* (rechts).

<br clear="right">

### YouTube-Abos

Wähle **YouTube-Abos** und ersetze `@your-channel` durch einen Handle, eine Kanal-ID oder einen YouTube-Link
mit `/@handle` oder `/channel/UC…`. Unter **YouTube-API-Key …** öffnest du die [Google Cloud Console](https://console.cloud.google.com/apis/library/youtube.googleapis.com).
Aktiviere die YouTube Data API v3 und erstelle unter **Anmeldedaten** einen auf diese API beschränkten Schlüssel.
Füge ihn in der App ein. Windows speichert ihn verschlüsselt für alle YouTube-Screens.

Die App fragt standardmäßig alle 60 Sekunden ab (30–3600 s). [YouTube rundet die öffentliche Zahl auf drei signifikante Stellen ab](https://developers.google.com/youtube/v3/docs/channels#statistics.subscriberCount).
Das Tagesplus vergleicht den aktuellen Stand mit der ersten Messung des PCs seit Mitternacht.
Bei Ziel 0 wählt die App automatisch den nächsten Meilenstein. Konfetti und optional fünf Sekunden grünes
Umgebungslicht signalisieren einen Anstieg. Das Licht bleibt nachts und bei ausgeschalteter Beleuchtung unverändert.

**PC aus → Live** benötigt Stationsfirmware ab 0.4.6 und eine USB-Kopplung. Eine bestehende Kopplung für
WLAN-Updates genügt. Die Station erhält den Schlüssel verschlüsselt für diesen Kanal und zeigt die Zahl mit
der letzten Abrufzeit an. Ohne passende Station bleibt der letzte Stand. Wähle **Letzter Inhalt**, um die
Abfrage auf den PC zu beschränken. Um einen früher übertragenen Schlüssel zu widerrufen, lösche ihn in Google Cloud.

### Feedreader

<img align="right" width="128" src="docs/widgets/feed-reader-simple.png" alt="Feedreader, Simple"> <img align="right" width="128" src="docs/widgets/feed-reader-cyberpunk.png" alt="Feedreader, Cyberpunk">

Die neuesten 9 Überschriften eines Atom- oder RSS-Feeds (RSS 0.91/0.92/1.0/2.0, Atom 1.0), 3 pro Seite. Die Seitenwechsel stecken in der Animation, die App sendet daher nur bei neuen Überschriften.

Live auf der [ESP32-Station](#esp32-station-optional): Die Station holt den Feed selbst und zeigt alle 10 Sekunden die nächste Seite, ohne die Schiebe-Animation.

Themes *Cyberpunk* (links) und *Simple* (rechts).

<br clear="right">

### Website-Status

<img align="right" width="128" src="docs/widgets/website-status-simple.png" alt="Website-Status, Simple"> <img align="right" width="128" src="docs/widgets/website-status-cyberpunk.png" alt="Website-Status, Cyberpunk">

Ob eine Website erreichbar ist: online/offline, HTTP-Status, Antwortzeit und Uhrzeit der letzten Prüfung. Läuft auch live auf der [ESP32-Station](#esp32-station-optional), die die Adresse dann selbst prüft.

Themes *Cyberpunk* (links) und *Simple* (rechts).

<br clear="right">

### Claude-Status

<img align="right" width="128" src="docs/widgets/claude-status-simple.png" alt="Claude-Status, Simple"> <img align="right" width="128" src="docs/widgets/claude-status-cyberpunk.png" alt="Claude-Status, Cyberpunk">

Projekt, aktueller Schritt und Tätigkeit von [Claude Code](#claude-code-anbindung).

Themes *Cyberpunk* (links) und *Simple* (rechts).

<br clear="right">

### Claude-NPC

Eine animierte Figur je Claude-Zustand (GIFs in `widgets/claude-npc/`, durch eigene ersetzbar).

| denkt | liest | codet | wartet | fertig | schläft |
| :---: | :---: | :---: | :---: | :---: | :---: |
| <img width="104" src="docs/widgets/claude-npc-thinking.gif" alt="Claude-NPC: denkt"> | <img width="104" src="docs/widgets/claude-npc-reading.gif" alt="Claude-NPC: liest"> | <img width="104" src="docs/widgets/claude-npc-coding.gif" alt="Claude-NPC: codet"> | <img width="104" src="docs/widgets/claude-npc-waiting.gif" alt="Claude-NPC: wartet"> | <img width="104" src="docs/widgets/claude-npc-done.gif" alt="Claude-NPC: fertig"> | <img width="104" src="docs/widgets/claude-npc-sleeping.gif" alt="Claude-NPC: schläft"> |

### Claude-NPC (gezeichnet)

Dieselbe Idee, komplett im Code gezeichnet; Körperfarbe wählbar. Jubelt eine Weile, nachdem Claude fertig ist.

| denkt | liest | codet | wartet | jubelt | wartet ab | schläft |
| :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| <img width="88" src="docs/widgets/claude-npc-pixel-thinking.gif" alt="Claude-NPC (gezeichnet): denkt"> | <img width="88" src="docs/widgets/claude-npc-pixel-reading.gif" alt="Claude-NPC (gezeichnet): liest"> | <img width="88" src="docs/widgets/claude-npc-pixel-coding.gif" alt="Claude-NPC (gezeichnet): codet"> | <img width="88" src="docs/widgets/claude-npc-pixel-waiting.gif" alt="Claude-NPC (gezeichnet): wartet"> | <img width="88" src="docs/widgets/claude-npc-pixel-cheering.gif" alt="Claude-NPC (gezeichnet): jubelt"> | <img width="88" src="docs/widgets/claude-npc-pixel-standing.gif" alt="Claude-NPC (gezeichnet): wartet ab"> | <img width="88" src="docs/widgets/claude-npc-pixel-sleeping.gif" alt="Claude-NPC (gezeichnet): schläft"> |

### Text

<img align="right" width="128" src="docs/widgets/text.png" alt="Text">

Das einfachste Beispiel: fester Text in wählbarer Farbe und Größe.

<br clear="right">

### Bild-, GIF- und Video-Datei

Eingebaut: Datei wählen, Ausschnitt in der Vorschau ziehen, das Mausrad zoomt. Videos können sich über zwei Screens erstrecken.

**Grenzen für Animationen:** höchstens 600 Bilder und 3,8 MB pro GIF. Größere Dateien spielt das Gerät nicht
vollständig ab, sehr große lassen es abstürzen. Ein Video über zwei Screens lädt jede Hälfte einzeln; exakt
synchron laufen sie daher nicht garantiert (Versatz einstellbar).

## Eigene Widgets schreiben

Jede `.js`-Datei in `widgets/` ist ein Widget. Speichern lädt es sofort neu; **Widgets-Ordner** in der App öffnet den Ordner.

### Standbild

```js
export default {
  name: 'Mein Widget',
  interval: 1000,                       // ms zwischen draw()-Aufrufen; auch als Funktion (ctx) => ms
  sendGap: 3000,                        // Mindestabstand zwischen zwei Bildern ans Gerät
  options: { color: '#ff0000', n: 3 },  // erscheinen als Eingabefelder unter dem Screen
  choices: { theme: ['A', 'B'] },       // optional: Option als Dropdown
  pick: { folder: 'folder' },           // optional: Option per Ordner-Dialog
  labels: { color: { en: 'Color', de: 'Farbe' } }, // optional: Beschriftung der Optionen je Sprache
  // font: false,                       // optional: Widget zeichnet keinen Text – blendet die Schriftauswahl aus
  draw(g, ctx) {                        // g = CanvasRenderingContext2D, 128×128, schwarz vorbelegt
    g.fillStyle = ctx.options.color;
    g.fillText(ctx.now.toLocaleTimeString(), 10, 60);
  },
};
```

`name` kann ebenfalls zweisprachig sein: `name: { en: 'Clock', de: 'Uhr' }`. `draw` darf `async` sein. Gesendet wird nur, wenn sich das Bild gegenüber dem zuletzt gesendeten geändert hat:
`interval` bestimmt, wie schnell eine Änderung bemerkt wird, `sendGap`, wie dicht Bilder aufeinander folgen dürfen.

Alle Displays teilen sich eine Warteschlange. Während einer Übertragung ersetzt ein neuer Stand den
wartenden Auftrag desselben Displays und behält dessen Platz. Die laufende Übertragung wird abgeschlossen.
Bei GIFs wartet die App nach der Geräteantwort zusätzlich auf den vollständigen Abruf der Datei.

### Animation

Statt `draw` liefert das Widget je Zustand eine Endlosschleife. Die App sendet die aktuelle Schleife als GIF über eine feste Adresse pro Display.

```js
export default {
  name: 'Mein animiertes Widget',
  frames: 16,     // Bilder pro Schleife
  delay: 120,     // ms pro Bild (10-ms-Schritte, für alle Bilder gleich – das Gerät kennt keine unterschiedlichen Dauern)
  interval: 500,  // so oft wird state() abgefragt
  sendGap: 4000,  // Mindestabstand zwischen zwei Schleifen ans Gerät
  state(ctx) { return ctx.claude.state; },
  drawFrame(g, ctx, state, k, n) { /* Bild k von n zeichnen */ },
};
```

Alternativ fertige GIF-Dateien je Zustand (Pfade relativ zu `widgets/`, jedes Bild wird mittig auf 128×128 zugeschnitten):

```js
export default {
  name: 'Mein Charakter',
  gifs: { working: 'mein-charakter/arbeitet.gif', idle: 'mein-charakter/wartet.gif' },
  state(ctx) { return ctx.claude.state === 'working' ? 'working' : 'idle'; },
};
```

### Kontext `ctx`

| Feld | Inhalt |
| --- | --- |
| `now` | aktuelles `Date` |
| `lang`, `locale` | in der App gewählte Sprache (`'en'` oder `'de'`) und passendes Gebietsschema für Datum und Zahlen (`'en-US'`, `'de-DE'`) |
| `t(text)` | Text in der gewählten Sprache: `ctx.t({ en: 'Loading', de: 'Lade' })` |
| `options` | eingestellte Werte |
| `font` | pro Screen gewählte Schriftart, z. B. ``g.font = `bold 20px "${ctx.font}"` `` |
| `state` | Objekt, das zwischen den Aufrufen erhalten bleibt |
| `sys` | `{ cpu, memUsed, memTotal }` |
| `temps()` | `{ cpu, cpuSource, gpu, gpuName, gpuLoad, gpuFan, gpuPower }` in °C bzw. % / W |
| `git(folder, fetchMinutes)` | `{ name, owner, branch, hash, time, author, subject, ahead, behind, dirty }` |
| `claude` | `{ state, activity, step, project, tool }` – was Claude Code gerade tut |
| `codex` | Gleiche Felder wie `claude`, für lokale Codex-Sitzungen |
| `fetchText(url)`, `fetchJson(url)` | Web-Abrufe ohne CORS-Einschränkung, Zeichensatz wird erkannt |
| `httpStatus(url)` | `{ ok, status, ms, error }` – Erreichbarkeit einer Web-Adresse (Status 0 = keine Antwort) |
| `wrap(text, width)` | Text in Zeilen umbrechen |

### Live auf der ESP32-Station

Ein Widget kann sich zusätzlich für die [ESP32-Station](#esp32-station-optional) beschreiben, die es dann weiterlaufen
lässt, während der PC aus ist. `station(g, ctx)` liefert die Bausteine; die App zeichnet sie mit dem Canvas (gleiche
Schriften, Kantenglättung und Glow), die Station setzt sie nur noch einmal pro Minute zusammen. `g` ist eine
Hilfsfläche zum Ausmessen von Text. Ein vollständiges Beispiel ist `widgets/clock.js`.

```js
station(g, ctx) {
  return {
    background(g) { /* alles, was sich nie ändert, auf Schwarz */ },
    overlay(g) { /* optional, über allem, z. B. Scanlines */ },
    lists: { weekday: { by: 'weekday', values: ['So', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa'] } },
    items: [
      { x: 64, align: 'center', runs: [
        { text: '{HH}:{mm}', font: `bold 40px "${ctx.font}"`, color: '#30c0ff', glow: ['#30c0ff', 8], baseline: 'middle', y: 50 },
      ] },
      { x: 64, align: 'center', runs: [{ text: '{weekday} {DD}.{MM}.', font: `14px "${ctx.font}"`, color: '#999', baseline: 'top', y: 80 }] },
    ],
    sprites: [{ x: 0, y: 100, w: 128, h: 20, by: 'm5', count: 12, draw(g, i) { /* Variante i, an ihrer Stelle gezeichnet */ } }],
  };
},
```

Platzhalter: `{HH}` `{H}` Stunde, `{hh}` Stunde 1–12, `{mm}` Minute, `{DD}` `{D}` Tag, `{MM}` `{M}` Monat, `{YYYY}`,
`{WW}` Kalenderwoche, dazu die Namen der `lists`. `by` wählt einen Listeneintrag oder eine Sprite-Variante: `weekday`
(Sonntag = 0), `month`, `ampm`, `hour`, `minute`, `m5` (Minute / 5). Die Station rechnet mit der Zeitzone des PCs
samt Sommerzeit.

Platzhalter für Daten, die die Station selbst abruft: `sources` nennt Web-Adressen mit dem Typ `json` (Werte aus Pfaden
in der Antwort, z. B. `0.commit.message`), `rss` (`{feed.items.0}` … Überschriften eines RSS- oder Atom-Feeds) oder
`status` (`ok` = `up`/`down`, `code`, `ms`). Jede Quelle hat zusätzlich `{name.at}`, die Uhrzeit des letzten Abrufs.
`initial` enthält die Werte, die die App gerade hat, damit schon das erste Bild vollständig ist. `by: '@ci.state'` mit
`keys` wählt Farben (`choose`), Listeneinträge oder Sprite-Varianten nach einem Wert. Items mit `w` werden mit „…“
gekürzt, mit `lines` und `lineHeight` umgebrochen. `page: { list: 'feed.items', per: 3, max: 3, every: 10 }` blättert
eine Liste als `{page.0}` … `{page.2}` durch, mit `by: 'page'` (`'0/3'`, `'1/3'`, …) für eine Seitenanzeige.
Beispiele: `widgets/feed.js`, `widgets/git-status.js`, `widgets/website.js`.

`station()` darf `async` sein und `null` liefern, solange das Widget noch keine Daten hat; die App versucht es alle 30
Sekunden erneut.

## Claude-Code-Anbindung

Die App lauscht auf `127.0.0.1:47800`. Claude-Code-Hooks melden dorthin jeden Schritt. Eingeschaltet werden sie über
**Claude-Code-Hooks** im Menü des Symbols im Infobereich, aus dem Quellcode auch mit

```powershell
npm run install-hooks
```

Das trägt die Hooks in `~/.claude/settings.json` ein (eine Sicherung wird daneben abgelegt); der Menüeintrag oder
`npm run uninstall-hooks` entfernt sie wieder. Sie gelten für neu gestartete Claude-Sitzungen. Genutzt wird der Status
von den Claude-Widgets und vom Umgebungslicht.

## Codex-Anbindung

1. Schalte **Codex-Hooks** im Tray-Menü ein. Aus dem Quellcode geht das mit `npm run install-hooks -- --codex`.
2. Öffne in der Codex-CLI **/hooks**, prüfe die Times-Gate-Einträge und bestätige sie. Starte eine neue lokale Sitzung.
3. Wähle im Status-Widget oder einer der beiden NPC-Varianten unter **Quelle** den Eintrag **Codex**.
   Jeder Screen hat seine eigene Quelle. Bestehende Screens bleiben bei Claude.
4. Wähle für das Licht unter **Status folgen** unabhängig davon **Codex**, **Claude** oder **Aus**.

Die App ergänzt `~/.codex/hooks.json` (bei gesetztem `CODEX_HOME` dort) und sichert eine vorhandene Datei als
`hooks.json.timesgate-backup`. Deaktiviere den Menüeintrag oder nutze `npm run uninstall-hooks -- --codex`, um die Einträge zu entfernen.

Die [lokalen Codex-Hooks](https://learn.chatgpt.com/docs/hooks) senden vollständige Ereignisse einschließlich möglicher
Prompt- und Werkzeugdaten über `curl.exe` an `127.0.0.1:47800/codex`. Es ist kein API-Key nötig.
Welche Schritte sichtbar sind, hängt von den gemeldeten Ereignissen ab. Cloud-Sitzungen liefern keine lokalen Kommando-Hooks.

## Umgebungslicht

<img width="420" src="docs/light.png" alt="Das Fenster Licht: Farbe, Helligkeit, Effekt und die Farben je Claude-Zustand">

**Licht …** steuert die seitliche RGB-Beleuchtung der Times Gate: an/aus, Farbe, Helligkeit, Effekt (0–11)
und automatischen Farbwechsel. Beim ersten Start übernimmt die App die Einstellung vom Gerät.

Mit **Status folgen** zeigt das Licht den gewählten Agentenstatus in einer eigenen Farbe je Zustand
(denkt, liest, codet, wartet, fertig). Ohne Aktivität kehrt es nach zwei Minuten zur festen Farbe zurück.

Ist der PC aus, setzt die [ESP32-Station](#esp32-station-optional) das Licht: die feste Farbe, oder die Farbe eines
Zustands, den ein Agent ihr mit `GET http://timesgate.local/mood?m=coding` meldet (`thinking`, `reading`, `coding`,
`waiting`, `done`, leer = keiner), solange **Status folgen** aktiv ist.

## Nachtmodus

<img width="420" src="docs/night.png" alt="Das Fenster Nacht: Mo–Fr 00:00–08:00 und Sa–So 02:30–10:00">

**Nacht …** schaltet zu festen Zeiten die Screens aus (oder dimmt sie) und das Umgebungslicht ab. Jeder Zeitraum hat
eigene Wochentage, z. B. Mo–Fr 00:00–08:00 und Sa–So 02:30–10:00. Ein Zeitraum über Mitternacht gehört zu dem Tag, an
dem er beginnt: Fr 23:00–07:00 ist die Nacht von Freitag auf Samstag. Solange die Screens aus sind, wird nichts
gesendet; am Ende der Nacht wird alles neu gesendet. Die ESP32-Station hält sich an dieselben Zeiten, während der PC
aus ist.

## ESP32-Station (optional)

Ist der PC aus, bleiben die Screens normalerweise stehen. Ein ESP32-Board im selben Netz kann übernehmen: Die
**Station** speichert für jeden Screen einen Inhalt und beliefert die Times Gate, solange die App nicht läuft. Die
Station ist optional und standardmäßig aus; ohne sie arbeitet die App genauso wie bisher. Die Firmware liegt in
[`station/`](station/README.md).

**Hardware:** ein klassischer ESP32 mit mindestens 4 MB Flash, z. B. ein ESP32 DevKit (WROOM-32) oder ein LilyGO
T-Display (das zusätzlich den Zustand der Station auf seinem Display zeigt). ESP32-S2/S3/C3 werden noch nicht
unterstützt. Mit 4 MB ist Platz für etwa 2 MB Inhalte, mit 16 MB für etwa 10 MB.

**Einrichten:**

<img width="420" src="docs/station.png" alt="Das Fenster Station: Station verwenden, Adresse, Display-Helligkeit, Installieren und WLAN">

1. Oben in der App **Station …** öffnen und **ESP32-Station verwenden** anhaken.
2. Das Board per USB anschließen, **Installieren …** klicken, den Board-Typ wählen und **Installieren**, dann seinen
   USB-Port wählen. Die App schreibt die Firmware (etwa 20 Sekunden), startet das Board neu und fragt nach WLAN und
   Passwort, die sie über das Kabel ans Board gibt. Danach nutzt die App die Station als `timesgate.local`.
   (Manche Boards brauchen einen USB-Treiber: CP210x oder CH340.)
   - **Von diesem PC** erscheint, wenn das gewählte Netz in Windows gespeichert ist: Die App übernimmt sein Passwort
     von Windows (Windows fragt vorher nach Administratorrechten). Hängt der PC nur am Kabel und hat kein WLAN, entfällt das.
   - **WPS** verbindet ohne Passwort: innerhalb von 2 Minuten die WPS-Taste am Router drücken.
   - Die Station nutzt nur 2,4-GHz-Netze.
3. **WLAN …** ändert später das Netz einer Station. **Display** stellt die Helligkeit des eigenen Displays der Station
   ein (LilyGO T-Display; ein langer Druck auf ihren linken Knopf ändert sie ebenfalls). Ohne die App: Beim ersten Start öffnet die Station außerdem das
   WLAN **TimesGate-Setup**, in dem man per Handy das Netz wählen kann.

**Firmware per WLAN aktualisieren**

Beim App-Update bleiben Aktivierung, Adresse, Display-Helligkeit und die Einstellungen pro Screen erhalten.
Die installierte App sichert diese Angaben zusätzlich in `%APPDATA%\MightY's Times Gate\station-settings.json`.
Wenn die verbundene Station eine ältere Firmware als die mitgelieferte verwendet, zeigt die App beim Start
beide Versionen an. **Später** blendet den Hinweis bis zum nächsten App-Start aus.
Bei gleicher oder neuerer Stationsfirmware erscheint kein Hinweis.

Beim 16-MB-Layout installierst du Firmware 0.4.3 oder neuer einmal per USB über **Station → Installieren …**.
Die App koppelt dabei den PC mit der Station. Auf einem neuen PC kannst du die Kopplung über **WLAN …**
mit angeschlossenem USB-Kabel nachholen. Windows schützt den gespeicherten Schlüssel im Benutzerprofil.

Öffne bei künftigen Versionen **Station → WLAN-Update …** und bestätige den Versionswechsel.
Die App verwendet die mitgelieferte Firmware für dein Board. Lass die Station bis zur Bestätigung des Neustarts am Strom.
Die Station prüft die Übertragung und aktiviert die neue Firmware im zweiten Speicherbereich.
WLAN-Einstellungen und Widgets bleiben beim WLAN-Update erhalten. Die 4- und 8-MB-Layouts benötigen weiterhin USB.

Nimmt man den Haken bei **ESP32-Station verwenden** heraus, lässt die Station alle Screens in Ruhe; sie übernimmt also nie,
während die App läuft.

- **PC-Modus:** Die App meldet sich alle 15 Sekunden bei der Station und spricht weiter selbst mit der Times Gate.
- **Idle-Modus:** Hört die Station 60 Sekunden nichts von der App, oder beendet man die App, schickt die Station ihre
  Inhalte an die Times Gate. Meldet sich die App zurück, beendet die Station den laufenden Befehl und die App sendet
  alle Screens neu.
- Steht eine Adresse unter **Station …** (vom Installer gesetzt oder für eine anders eingerichtete Station
  eingetragen), bekommt jeder Screen die Auswahl **PC aus**:
  - **live** – die Station zeichnet das Widget selbst und hält es aktuell (bei Widgets, die das
    [unterstützen](#live-auf-der-esp32-station): Uhr, Git-Repo auf GitHub, Feedreader, Website-Status). Feeds,
    GitHub und Websites ruft sie selbst ab, während der PC aus ist.
  - **letzter Inhalt** – die App lädt hoch, was sie dort zuletzt gezeigt hat, höchstens alle 10 Minuten und beim Beenden
  - **nicht anfassen**

Was die Station im Idle-Modus an die Times Gate geschickt hat, von der Station zurückgelesen (`/m/<Datei>` und `/render`):

| Claude-Status | Claude-NPC | Feedreader | Uhr | Git-Repo |
| :-: | :-: | :-: | :-: | :-: |
| <img width="128" src="docs/idle/1-claude-status.jpg" alt="Claude-Status, letzter Inhalt"> | <img width="128" src="docs/idle/2-claude-npc.gif" alt="Claude-NPC, letzter Inhalt"> | <img width="128" src="docs/idle/3-feed-reader.jpg" alt="Feedreader, live"> | <img width="128" src="docs/idle/4-clock.jpg" alt="Uhr, live"> | <img width="128" src="docs/idle/5-git-repo.jpg" alt="Git-Repo, live"> |
| letzter Inhalt | letzter Inhalt | live | live | live |

Animationen über 2 MB bleiben auf dem PC; das Hochladen zur Station schafft etwa 30 kB/s. Die Station prüft die
Zertifikate von HTTPS-Adressen nicht (zu wenig Speicher für einen Zertifikatspeicher), sie liest daher nur öffentliche
Daten.

## Autostart

Im Menü des Symbols im Infobereich schaltet **Mit Windows starten** den Autostart ein. Die App legt dazu eine Verknüpfung
im Autostart-Ordner (`shell:startup`) an und startet bei der Anmeldung ohne Fenster. Aus dem Quellcode
vorher einmal `npm run build` (oder `npm start`) ausführen.

Aus dem Quellcode ohne Autostart lässt sich die App unabhängig von einem Terminal so starten:

```powershell
Start-Process ".\node_modules\electron\dist\electron.exe" -ArgumentList '"."'
```

## Geräte-API (Times Gate 2)

Divoom hat für die Times Gate 2 keine offizielle API-Dokumentation veröffentlicht. Diese Befehle wurden am Gerät ermittelt
und werden von der App benutzt – alle als `POST http://<ip>:9000/divoom_api` mit JSON-Körper `{ "Command": … }`:

| Befehl | Zweck |
| --- | --- |
| `Draw/SendHttpGif` | Standbild auf einen Screen: `LcdArray` (z. B. `[0,0,1,0,0]`), `PicData` = Base64-**JPEG**, `PicID` muss immer steigen |
| `Device/PlayGif` | Animation: `LcdArray`, `FileName: [url]` – das Gerät lädt das GIF selbst von der URL |
| `Channel/SetBrightness` | Helligkeit der Screens |
| `Channel/GetOnOffScreen` | Erreichbarkeit prüfen |
| `Channel/GetRGBInfo` / `Channel/SetRGBInfo` | Umgebungslicht lesen/setzen: `OnOff, KeyOnOff, Brightness, SelectLightIndex, ColorCycle, Color, LightList: [{ SelectEffect }]` – beim Setzen immer die vollständige Einstellung senden |
| `Channel/GetClockInfo`, `Device/GetWeatherInfo` | bekannt, aber nicht verwendet |

Beobachtungen:

- Unbekannte Befehle beantwortet das Gerät mit `"Only accept JSON parameters"`, bekannte mit `ReturnCode 0`.
- Bilder mit einer `PicID`, die kleiner ist als eine schon gesehene, werden stillschweigend verworfen; die App zählt daher ab der aktuellen Unixzeit.
- Die App wartet nach einem Bild 1,5 Sekunden, nach anderen Befehlen 500 ms und nach Fehlern 5 Sekunden.
- Innerhalb eines GIFs spielt das Gerät alle Bilder im selben Takt ab.

## Projektstruktur

```
src/main/        Hauptprozess: Gerät, Medienserver, Claude-Status, Licht, Tray, Autostart
src/renderer/    Oberfläche und Widget-Laufzeit
src/preload.ts   Brücke zwischen Oberfläche und Hauptprozess
widgets/         Widgets (werden zur Laufzeit geladen)
station/         Firmware der optionalen ESP32-Station (PlatformIO)
scripts/         Temperaturabfrage, Claude-Hooks, Programmdatei, Bau der Station-Firmware
assets/          App-Symbol
```

## Lizenz

[MIT](LICENSE). „Divoom“ und „Times Gate“ sind Marken von Divoom; dieses Projekt steht in keiner Verbindung zu Divoom.
