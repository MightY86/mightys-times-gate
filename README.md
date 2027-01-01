# MightY's Times Gate

**English** | [Deutsch](README.de.md)

Desktop app (Electron + TypeScript) for the **Divoom Times Gate 2**: each of the five 128×128 screens gets a widget –
clock, system load, temperatures, Git status, feed reader, website status, GIFs, videos or your own widget written in a few lines.
It also controls the ambient light and shows what [Claude Code](https://claude.com/claude-code) and [Codex](#codex-integration) are doing right now.

![MightY's Times Gate: preview of the five screens with Claude status, Claude NPC, feed reader, clock and Git repo](docs/screenshot.png)

![The Divoom Times Gate 2 showing the same five widgets](docs/device.jpg)

## Contents

- [Features](#features)
- [Requirements](#requirements)
- [Installation and start](#installation-and-start)
- [Usage](#usage)
- [Included widgets](#included-widgets)
- [Writing your own widgets](#writing-your-own-widgets)
- [Claude Code integration](#claude-code-integration)
- [Codex integration](#codex-integration)
- [Ambient light](#ambient-light)
- [Night mode](#night-mode)
- [ESP32 station (optional)](#esp32-station-optional)
- [Autostart](#autostart)
- [Device API (Times Gate 2)](#device-api-times-gate-2)
- [Project structure](#project-structure)
- [License](#license)

## Features

- Preview of all five screens in the app; widget and font selectable per screen
- Interface and widgets in English or German
- Widgets are plain JavaScript files that reload instantly when saved
- Still images **and** animations: animations are encoded as GIFs and played by the device itself
- Only sends when the image actually changes
- GIF and video files (crop region selectable with the mouse, videos can span two screens)
- Ambient light: color, brightness, effect – optionally following the Claude or Codex status
- Night mode with time spans per weekday: screens off or dimmed, light off
- Keeps running in the notification area, optional Windows autostart
- Optional ESP32 station that keeps the screens supplied while the PC is off, with clock, feed, GitHub repo and website status kept live

## Requirements

- Windows 10/11 (autostart, temperatures and the program file are Windows-specific)
- A Divoom Times Gate 2 on the same network (developed and tested with version 2; the first Times Gate has not been tried)
- For animations: the Windows firewall must allow incoming connections to the app (the device downloads the GIFs from it)
- Optional: NVIDIA graphics card (`nvidia-smi`) for the GPU temperature,
  [LibreHardwareMonitor](https://github.com/LibreHardwareMonitor/LibreHardwareMonitor) for the real CPU core temperature

## Installation and start

### Installer

Download `MightYs-Times-Gate-Setup-<version>.exe` from the
[latest release](https://github.com/MightY86/mightys-times-gate/releases/latest) and run it. It installs for the
current user, no administrator rights needed.

The installer is not code-signed, so Windows SmartScreen may warn on first start: click **More info** → **Run anyway**.

The installed app keeps its settings and widgets in `%APPDATA%\MightY's Times Gate` (`config.json`, `widgets\`).
The included widgets are copied there on first start; widgets you changed are not overwritten by updates.

### From source

Requires [Node.js](https://nodejs.org/) 20 or newer.

```powershell
npm install
npm start
```

`npm start` builds the project and starts the app. Settings and widgets then live in the project folder. Optionally,

```powershell
npm run make-exe
```

creates a program file "MightY's Times Gate.exe" with its own icon, so the app isn't listed as "Electron" in Task
Manager. Run it again after any `npm install` that updates Electron.

`npm run dist` builds the installer into `release\`. Pushing a tag such as `v0.1.0` (matching the version in
`package.json`) makes GitHub Actions build it and attach it to a release.

## Usage

1. At the top, enter the Times Gate's IP address or click **Search**: the app asks every address in the local network on port 9000 and also Divoom's service; with several devices a dropdown appears. On first start it searches by itself.
2. Choose a widget below each screen; its settings appear underneath.
3. **Language** switches the interface and the widgets between English and German (English by default).
4. **Send live** sends the content to the device; **Send all screens** transfers everything again (e.g. after something was changed on the device itself).
5. **Light …**, **Night …** and **Station …** open the settings that are rarely changed: [ambient light](#ambient-light),
   [night mode](#night-mode) and the [ESP32 station](#esp32-station-optional). Their state is shown at the bottom right.
6. **Restart …** asks for confirmation before restarting the Times Gate. The app pauses uploads and waits
   for two consecutive successful status checks. It gives the displays 15 seconds to load and checks
   the connection again. With **Send live** enabled it then resends the current
   widgets.
7. **Auto-restart** in the footer is enabled by default. Three local Times Gate API timeouts
   within two minutes trigger a restart attempt when **Send live** is enabled and night mode
   is inactive. After each attempt, the app requires at least 15 minutes and a successful widget
   upload before another automatic restart on the current device connection. A device that
   has stopped accepting commands may also fail to restart.

Closing or minimizing moves the app to the notification area (bottom right); quit it via **Quit** in the icon's menu.
Settings are stored in `config.json` (installed app: in `%APPDATA%MightY's Times Gate`, from source: in the project folder).

## Included widgets

### Clock

<img align="right" width="128" src="docs/widgets/clock-simple.png" alt="Clock, Simple"> <img align="right" width="128" src="docs/widgets/clock-cyberpunk.png" alt="Clock, Cyberpunk">

Time, date and calendar week (Cyberpunk: the bar shows the progress of the hour); color selectable (Simple). 24-hour or 12-hour time (AM/PM). Date format *Auto* (follows the app language), `DD.MM.YYYY`, `MM/DD/YYYY`, `DD/MM/YYYY`, `YYYY-MM-DD`, `D MMM YYYY` or `MMM D, YYYY`.

Themes *Cyberpunk* (left) and *Simple* (right).

<br clear="right">

### System

<img align="right" width="128" src="docs/widgets/system-simple.png" alt="System, Simple"> <img align="right" width="128" src="docs/widgets/system-cyberpunk.png" alt="System, Cyberpunk">

CPU and RAM usage.

Themes *Cyberpunk* (left) and *Simple* (right).

<br clear="right">

### Temperature

<img align="right" width="128" src="docs/widgets/temperature-simple.png" alt="Temperature, Simple"> <img align="right" width="128" src="docs/widgets/temperature-cyberpunk.png" alt="Temperature, Cyberpunk">

CPU and GPU temperature, GPU fan and power draw; warning colors from adjustable thresholds.

Themes *Cyberpunk* (left) and *Simple* (right).

<br clear="right">

### System + Temperature

<img align="right" width="128" src="docs/widgets/system-temperature-simple.png" alt="System + Temperature, Simple"> <img align="right" width="128" src="docs/widgets/system-temperature-cyberpunk.png" alt="System + Temperature, Cyberpunk">

RAM, CPU, CPU °C and GPU °C as vertical bars.

Themes *Cyberpunk* (left) and *Simple* (right).

<br clear="right">

### Git Repo

<img align="right" width="128" src="docs/widgets/git-repo-simple.png" alt="Git Repo, Simple"> <img align="right" width="128" src="docs/widgets/git-repo-cyberpunk.png" alt="Git Repo, Cyberpunk">

A local repository: name, owner, last commit and its age, outgoing, incoming and uncommitted changes. Fetches from the remote at a set interval. The status light (Cyberpunk) or header (Simple) turns green when everything is pushed and committed.

Live on the [ESP32 station](#esp32-station-optional) (only for repos on GitHub): the station asks GitHub every 10 minutes for the last commit of the branch and the result of the latest Actions run, which the footer shows instead of the local changes. GitHub allows 60 such requests per hour without signing in.

Themes *Cyberpunk* (left) and *Simple* (right).

<br clear="right">

### YouTube Subscribers

Choose **YouTube Subscribers** and replace `@your-channel` with a handle, channel ID or YouTube URL
containing `/@handle` or `/channel/UC…`. Open **YouTube API key …** and go to the
[Google Cloud console](https://console.cloud.google.com/apis/library/youtube.googleapis.com). Enable YouTube Data API v3,
create a key under **Credentials**, restrict it to that API and enter it in the app. Windows encrypts the shared key locally.

The default refresh interval is 60 seconds (30–3600 s). [YouTube rounds the count down to three significant figures](https://developers.google.com/youtube/v3/docs/channels#statistics.subscriberCount).
The daily change uses the first PC reading since local midnight. Goal 0 picks the next milestone automatically.
Increases can trigger confetti and five seconds of green ambient light. The light stays unchanged at night or when off.

**PC off → Live** requires station firmware 0.4.6 or later and USB pairing. Existing WiFi update pairing works.
The station receives a channel-bound encrypted key and shows the count and last fetch time. Otherwise the last
image is used. Select **Last content** to query YouTube only from the PC. Revoke a previously shared key in Google Cloud.

### Feed Reader

<img align="right" width="128" src="docs/widgets/feed-reader-simple.png" alt="Feed Reader, Simple"> <img align="right" width="128" src="docs/widgets/feed-reader-cyberpunk.png" alt="Feed Reader, Cyberpunk">

The latest 9 headlines of an Atom or RSS feed (RSS 0.91/0.92/1.0/2.0, Atom 1.0), 3 per page. The page changes are part of the animation, so the app only sends when there are new headlines.

Live on the [ESP32 station](#esp32-station-optional): the station fetches the feed itself and shows the next page every 10 seconds, without the slide animation.

Themes *Cyberpunk* (left) and *Simple* (right).

<br clear="right">

### Website Status

<img align="right" width="128" src="docs/widgets/website-status-simple.png" alt="Website Status, Simple"> <img align="right" width="128" src="docs/widgets/website-status-cyberpunk.png" alt="Website Status, Cyberpunk">

Whether a website is reachable: online/offline, HTTP status, response time and the time of the last check. Also runs live on the [ESP32 station](#esp32-station-optional), which then checks the address itself.

Themes *Cyberpunk* (left) and *Simple* (right).

<br clear="right">

### Claude Status

<img align="right" width="128" src="docs/widgets/claude-status-simple.png" alt="Claude Status, Simple"> <img align="right" width="128" src="docs/widgets/claude-status-cyberpunk.png" alt="Claude Status, Cyberpunk">

Project, current step and activity of [Claude Code](#claude-code-integration).

Themes *Cyberpunk* (left) and *Simple* (right).

<br clear="right">

### Claude NPC

An animated character for each Claude state (GIFs in `widgets/claude-npc/`, replaceable with your own).

| thinking | reading | coding | waiting | done | sleeping |
| :---: | :---: | :---: | :---: | :---: | :---: |
| <img width="104" src="docs/widgets/claude-npc-thinking.gif" alt="Claude NPC: thinking"> | <img width="104" src="docs/widgets/claude-npc-reading.gif" alt="Claude NPC: reading"> | <img width="104" src="docs/widgets/claude-npc-coding.gif" alt="Claude NPC: coding"> | <img width="104" src="docs/widgets/claude-npc-waiting.gif" alt="Claude NPC: waiting"> | <img width="104" src="docs/widgets/claude-npc-done.gif" alt="Claude NPC: done"> | <img width="104" src="docs/widgets/claude-npc-sleeping.gif" alt="Claude NPC: sleeping"> |

### Claude NPC (pixel)

The same idea, drawn entirely in code; body color selectable. Cheers for a while after Claude has finished.

| thinking | reading | coding | waiting | cheering | idle | sleeping |
| :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| <img width="88" src="docs/widgets/claude-npc-pixel-thinking.gif" alt="Claude NPC (pixel): thinking"> | <img width="88" src="docs/widgets/claude-npc-pixel-reading.gif" alt="Claude NPC (pixel): reading"> | <img width="88" src="docs/widgets/claude-npc-pixel-coding.gif" alt="Claude NPC (pixel): coding"> | <img width="88" src="docs/widgets/claude-npc-pixel-waiting.gif" alt="Claude NPC (pixel): waiting"> | <img width="88" src="docs/widgets/claude-npc-pixel-cheering.gif" alt="Claude NPC (pixel): cheering"> | <img width="88" src="docs/widgets/claude-npc-pixel-standing.gif" alt="Claude NPC (pixel): idle"> | <img width="88" src="docs/widgets/claude-npc-pixel-sleeping.gif" alt="Claude NPC (pixel): sleeping"> |

### Text

<img align="right" width="128" src="docs/widgets/text.png" alt="Text">

The simplest example: fixed text in a chosen color and size.

<br clear="right">

### Image, GIF and video file

Built in: pick a file, drag the crop region in the preview, the mouse wheel zooms. Videos can span two screens.

**Limits for animations:** at most 600 frames and 3.8 MB per GIF. The device doesn't play larger files completely,
and very large ones crash it. A video spanning two screens loads each half separately, so they are not guaranteed
to run in exact sync (an offset can be set).

## Writing your own widgets

Every `.js` file in `widgets/` is a widget. Saving reloads it instantly; **Widgets folder** in the app opens the folder.

### Still image

```js
export default {
  name: { en: 'My widget', de: 'Mein Widget' }, // or simply a string
  interval: 1000,                       // ms between draw() calls; also possible as a function (ctx) => ms
  sendGap: 3000,                        // minimum interval between two images sent to the device
  options: { color: '#ff0000', n: 3 },  // shown as input fields below the screen
  choices: { theme: ['A', 'B'] },       // optional: option as a dropdown
  pick: { folder: 'folder' },           // optional: option chosen via a folder dialog
  labels: { color: { en: 'Color', de: 'Farbe' } }, // optional: option labels per language
  // font: false,                       // optional: the widget draws no text – hides the font selection
  draw(g, ctx) {                        // g = CanvasRenderingContext2D, 128×128, prefilled black
    g.fillStyle = ctx.options.color;
    g.fillText(ctx.now.toLocaleTimeString(ctx.locale), 10, 60);
  },
};
```

`draw` may be `async`. An image is only sent when it differs from the last one sent: `interval` determines how
quickly a change is noticed, `sendGap` how closely images may follow each other.

All screens share one upload queue. Each screen keeps its place when a newer update replaces its
pending upload. The current transfer runs to completion. For GIFs, the app waits for both the device
response and the full file download.

### Animation

Instead of `draw`, the widget provides an endless loop per state. The app sends the current loop as a GIF using a fixed URL per screen.

```js
export default {
  name: 'My animated widget',
  frames: 16,     // frames per loop
  delay: 120,     // ms per frame (10 ms steps, the same for all frames – the device ignores per-frame durations)
  interval: 500,  // how often state() is queried
  sendGap: 4000,  // minimum interval between two loops sent to the device
  state(ctx) { return ctx.claude.state; },
  drawFrame(g, ctx, state, k, n) { /* draw frame k of n */ },
};
```

Alternatively, ready-made GIF files per state (paths relative to `widgets/`, each frame is center-cropped to 128×128):

```js
export default {
  name: 'My character',
  gifs: { working: 'my-character/working.gif', idle: 'my-character/idle.gif' },
  state(ctx) { return ctx.claude.state === 'working' ? 'working' : 'idle'; },
};
```

### Context `ctx`

| Field | Content |
| --- | --- |
| `now` | current `Date` |
| `lang`, `locale` | language chosen in the app (`'en'` or `'de'`) and the matching locale for dates and numbers (`'en-US'`, `'de-DE'`) |
| `t(text)` | text in the chosen language: `ctx.t({ en: 'Loading', de: 'Lade' })` |
| `options` | configured values |
| `font` | font chosen for this screen, e.g. ``g.font = `bold 20px "${ctx.font}"` `` |
| `state` | object that persists between calls |
| `sys` | `{ cpu, memUsed, memTotal }` |
| `temps()` | `{ cpu, cpuSource, gpu, gpuName, gpuLoad, gpuFan, gpuPower }` in °C or % / W |
| `git(folder, fetchMinutes)` | `{ name, owner, branch, hash, time, author, subject, ahead, behind, dirty }` |
| `claude` | `{ state, activity, step, project, tool }` – what Claude Code is doing right now |
| `codex` | Same fields as `claude`, for local Codex sessions |
| `fetchText(url)`, `fetchJson(url)` | web requests without CORS restrictions, character set is detected |
| `httpStatus(url)` | `{ ok, status, ms, error }` – reachability of a web address (status 0 = no answer) |
| `wrap(text, width)` | wrap text into lines |

### Live on the ESP32 station

A widget can additionally describe itself for the [ESP32 station](#esp32-station-optional), which then keeps it
running while the PC is off. `station(g, ctx)` returns the building blocks; the app draws them with the canvas
(same fonts, antialiasing and glow) and the station only puts them together once a minute. `g` is a scratch canvas
for measuring text. See `widgets/clock.js` for a complete example.

```js
station(g, ctx) {
  return {
    background(g) { /* everything that never changes, drawn on black */ },
    overlay(g) { /* optional, drawn over everything, e.g. scanlines */ },
    lists: { weekday: { by: 'weekday', values: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] } },
    items: [
      { x: 64, align: 'center', runs: [
        { text: '{HH}:{mm}', font: `bold 40px "${ctx.font}"`, color: '#30c0ff', glow: ['#30c0ff', 8], baseline: 'middle', y: 50 },
      ] },
      { x: 64, align: 'center', runs: [{ text: '{weekday} {DD}.{MM}.', font: `14px "${ctx.font}"`, color: '#999', baseline: 'top', y: 80 }] },
    ],
    sprites: [{ x: 0, y: 100, w: 128, h: 20, by: 'm5', count: 12, draw(g, i) { /* variant i, drawn at its place */ } }],
  };
},
```

Placeholders: `{HH}` `{H}` hour, `{hh}` hour 1–12, `{mm}` minute, `{DD}` `{D}` day, `{MM}` `{M}` month, `{YYYY}`,
`{WW}` calendar week, plus the names of `lists`. `by` picks a list entry or sprite variant: `weekday` (Sunday = 0),
`month`, `ampm`, `hour`, `minute`, `m5` (minute / 5). The station uses the PC's time zone including daylight saving time.

Placeholders for data the station fetches itself: `sources` lists web addresses with the type `json` (values from
paths in the answer, e.g. `0.commit.message`), `rss` (`{feed.items.0}` … headlines of an RSS or Atom feed) or
`status` (`ok` = `up`/`down`, `code`, `ms`). Every source also has `{name.at}`, the time of the last fetch. `initial`
holds the values the app has right now, so the first image is complete. `by: '@ci.state'` with `keys` picks colors
(`choose`), list entries or sprite variants by a value. Items with `w` are cut with "…", with `lines` and
`lineHeight` they are wrapped. `page: { list: 'feed.items', per: 3, max: 3, every: 10 }` pages through a list as
`{page.0}` … `{page.2}`, with `by: 'page'` (`'0/3'`, `'1/3'`, …) for a page indicator. Examples: `widgets/feed.js`,
`widgets/git-status.js`, `widgets/website.js`.

`station()` may be `async` and return `null` while the widget has no data yet; the app tries again every 30 seconds.

## Claude Code integration

The app listens on `127.0.0.1:47800`. Claude Code hooks report every step there. Turn them on with
**Claude Code hooks** in the menu of the notification-area icon, or from source with

```powershell
npm run install-hooks
```

This adds the hooks to `~/.claude/settings.json` (a backup is stored next to it); unchecking the menu entry or
`npm run uninstall-hooks` removes them again. They apply to newly started Claude sessions. The status is used by the
Claude widgets and the ambient light.

## Codex integration

1. Enable **Codex hooks** in the tray menu, or run `npm run install-hooks -- --codex` from source.
2. Open **/hooks** in the Codex CLI, review and trust the Times Gate entries, then start a new local session.
3. Select **Codex** under **Source** in the status widget or either NPC widget.
   Each screen has its own source. Existing screens keep using Claude.
4. In the light settings, choose **Codex**, **Claude** or **Off** independently under **Follow status**.

The app updates `~/.codex/hooks.json` (under `CODEX_HOME` if set) and backs up an existing file as
`hooks.json.timesgate-backup`. Uncheck the tray item or run `npm run uninstall-hooks -- --codex` to remove the entries.

[Local Codex hooks](https://learn.chatgpt.com/docs/hooks) send full events, which may contain prompts and tool data,
via `curl.exe` to `127.0.0.1:47800/codex`. No API key is needed. Visible steps depend on which events Codex emits.
Cloud sessions do not run local command hooks.

## Ambient light

<img width="420" src="docs/light.png" alt="The Light window: color, brightness, effect and the colors per Claude state">

**Light …** controls the Times Gate's side RGB lighting: on/off, color, brightness, effect (0–11) and
automatic color cycling. On first start the app takes over the device's current setting.

With **Follow status** the light shows the selected agent’s status with its own color per state
(thinking, reading, coding, waiting, done). Without activity it returns to the fixed color after two minutes.

While the PC is off, the [ESP32 station](#esp32-station-optional) sets the light: the fixed color, or the color of a
state an agent reports to it with `GET http://timesgate.local/mood?m=coding` (`thinking`, `reading`, `coding`,
`waiting`, `done`, empty = none), as long as **Follow status** is on.

## Night mode

<img width="420" src="docs/night.png" alt="The Night window: Mon–Fri 00:00–08:00 and Sat–Sun 02:30–10:00">

**Night …** switches the screens off (or dims them) and the ambient light off at set times. Every time span has its
own weekdays, e.g. Mon–Fri 00:00–08:00 and Sat–Sun 02:30–10:00. A span past midnight belongs to the day it starts on:
Fri 23:00–07:00 is the night from Friday to Saturday. While the screens are off nothing is sent; at the end of the
night everything is sent again. The ESP32 station follows the same times while the PC is off.

## ESP32 station (optional)

The screens normally go dark (or freeze) once the PC is off. An ESP32 board on the same network can take over: the
**station** stores content for every screen and supplies the Times Gate whenever the app is not running. The
station is optional and off by default; without it the app works exactly the same. The firmware is in
[`station/`](station/README.md).

**Hardware:** a classic ESP32 with at least 4 MB flash, e.g. an ESP32 DevKit (WROOM-32) or a LilyGO T-Display (which
also shows the station's state on its display). ESP32-S2/S3/C3 are not supported yet. With 4 MB there is room for
about 2 MB of content, with 16 MB about 10 MB.

**Setup:**

<img width="420" src="docs/station.png" alt="The Station window: use the station, its address, display brightness, Install and WiFi">

1. Open **Station …** at the top of the app and tick **Use an ESP32 station**.
2. Connect the board over USB, click **Install …**, choose the board type and **Install**, then pick its USB port.
   The app writes the firmware (about 20 seconds), restarts the board and asks for the WiFi network and password,
   which it passes to the board over the cable. Afterwards the app uses the station as `timesgate.local`.
   (USB driver needed for some boards: CP210x or CH340.)
   - **From this PC** appears when the chosen network is saved in Windows: the app takes its password from Windows
     (Windows asks for administrator rights first). Not available when the PC is on a cable and has no WiFi.
   - **WPS** connects without a password: press the WPS button on the router within 2 minutes.
   - The station only uses 2.4 GHz networks.
3. **WiFi …** changes the network of a station later. **Display** sets the brightness of the station's own display
   (LilyGO T-Display; a long press on its left button changes it too). Without the app: on its first start the station also opens the
   WiFi **TimesGate-Setup**, where a phone can choose the network.

**Updating firmware over WiFi**

App upgrades preserve the station's enabled state, address, display brightness and per-screen settings.
The installed app also backs these up in `%APPDATA%\MightY's Times Gate\station-settings.json`.
If the connected station runs older firmware than the app includes, the app shows both versions at startup.
**Later** hides the reminder until the next launch. Stations with the same or newer firmware get no prompt.

With the 16 MB layout, install firmware 0.4.3 or later once over USB via **Station → Install …**.
This pairs the PC with the station. To pair another PC, connect the USB cable and use **WiFi …**.
Windows protects the saved key in the user profile.

For future releases, choose **Station → WiFi update …** and confirm the version change.
The app uses the bundled firmware for your board. Keep the station powered until the app confirms the restart.
The station verifies the upload and activates the new firmware in the alternate slot.
WiFi updates preserve network settings and widgets. The 4 MB and 8 MB layouts still require USB.

Unticking **Use an ESP32 station** tells the station to leave all screens alone, so it never takes over while the app runs.

- **PC mode:** the app reports to the station every 15 seconds and keeps talking to the Times Gate itself.
- **Idle mode:** without word from the app for 60 seconds, or right away when it quits, the station sends its content
  to the Times Gate. When the app comes back, the station finishes its current command and the app sends all screens again.
- With an address under **Station …** (set by the installer, or typed in for a station set up otherwise), each
  screen gets a **PC off** choice:
  - **live** – the station draws the widget itself and keeps it current (for widgets that
    [support it](#live-on-the-esp32-station): clock, Git repo on GitHub, feed reader, website status). It fetches
    feeds, GitHub and websites itself while the PC is off.
  - **last content** – the app uploads what it last showed there, at most every 10 minutes and when quitting
  - **leave alone**

What the station sent to the Times Gate in idle mode, read back from the station (`/m/<file>` and `/render`):

| Claude Status | Claude NPC | Feed Reader | Clock | Git Repo |
| :-: | :-: | :-: | :-: | :-: |
| <img width="128" src="docs/idle/1-claude-status.jpg" alt="Claude Status, last content"> | <img width="128" src="docs/idle/2-claude-npc.gif" alt="Claude NPC, last content"> | <img width="128" src="docs/idle/3-feed-reader.jpg" alt="Feed Reader, live"> | <img width="128" src="docs/idle/4-clock.jpg" alt="Clock, live"> | <img width="128" src="docs/idle/5-git-repo.jpg" alt="Git Repo, live"> |
| last content | last content | live | live | live |

Animations larger than 2 MB stay on the PC; uploads to the station run at about 30 kB/s. The station does not check
the certificates of HTTPS addresses (too little memory for a certificate store), so it only reads public data.

## Autostart

In the menu of the notification-area icon, **Start with Windows** turns on autostart. The app
creates a shortcut in the startup folder (`shell:startup`) and starts without a window at login. From source, run
`npm run build` (or `npm start`) once beforehand.

From source without autostart, the app can be started independently of a terminal like this:

```powershell
Start-Process ".\node_modules\electron\dist\electron.exe" -ArgumentList '"."'
```

## Device API (Times Gate 2)

Divoom has not published official API documentation for the Times Gate 2. These commands were determined on the
device and are used by the app – all as `POST http://<ip>:9000/divoom_api` with a JSON body `{ "Command": … }`:

| Command | Purpose |
| --- | --- |
| `Draw/SendHttpGif` | still image on one screen: `LcdArray` (e.g. `[0,0,1,0,0]`), `PicData` = Base64 **JPEG**, `PicID` must always increase |
| `Device/PlayGif` | animation: `LcdArray`, `FileName: [url]` – the device downloads the GIF from the URL itself |
| `Channel/SetBrightness` | brightness of the screens |
| `Channel/GetOnOffScreen` | check reachability |
| `Channel/GetRGBInfo` / `Channel/SetRGBInfo` | read/set the ambient light: `OnOff, KeyOnOff, Brightness, SelectLightIndex, ColorCycle, Color, LightList: [{ SelectEffect }]` – always send the complete setting |
| `Channel/GetClockInfo`, `Device/GetWeatherInfo` | known, but not used |

Observations:

- The device answers unknown commands with `"Only accept JSON parameters"` and known ones with `ReturnCode 0`.
- Images with a `PicID` lower than one already seen are silently discarded; the app therefore counts from the current Unix time.
- The app waits 1.5 seconds after an image, 500 ms after other commands and 5 seconds after failures.
- Within a GIF, the device plays all frames at the same pace.

## Project structure

```
src/main/        main process: device, media server, Claude status, light, tray, autostart
src/renderer/    interface and widget runtime
src/preload.ts   bridge between interface and main process
widgets/         widgets (loaded at runtime)
station/         firmware of the optional ESP32 station (PlatformIO)
scripts/         temperature query, Claude hooks, program file, station firmware build
assets/          app icon
```

## License

[MIT](LICENSE). "Divoom" and "Times Gate" are trademarks of Divoom; this project is not affiliated with Divoom.
