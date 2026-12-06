# MightY's Times Gate

**English** | [Deutsch](README.de.md)

Desktop app (Electron + TypeScript) for the **Divoom Times Gate**: each of the five 128×128 screens gets a widget –
clock, system load, temperatures, Git status, feed reader, GIFs, videos or your own widget written in a few lines.
It also controls the ambient light and shows what [Claude Code](https://claude.com/claude-code) is doing right now.

![MightY's Times Gate: preview of the five screens with Claude status, Claude NPC, feed reader, clock and Git repo](docs/screenshot.png)

![The Divoom Times Gate showing the same five widgets](docs/device.jpg)

## Contents

- [Features](#features)
- [Requirements](#requirements)
- [Installation and start](#installation-and-start)
- [Usage](#usage)
- [Included widgets](#included-widgets)
- [Writing your own widgets](#writing-your-own-widgets)
- [Claude Code integration](#claude-code-integration)
- [Ambient light](#ambient-light)
- [Autostart](#autostart)
- [Device API (Times Gate)](#device-api-times-gate)
- [Project structure](#project-structure)
- [License](#license)

## Features

- Preview of all five screens in the app; widget and font selectable per screen
- Interface and widgets in English or German
- Widgets are plain JavaScript files that reload instantly when saved
- Still images **and** animations: animations are encoded as GIFs and played by the device itself
- Only sends when the image actually changes
- GIF and video files (crop region selectable with the mouse, videos can span two screens)
- Ambient light: color, brightness, effect – optionally following the Claude status
- Keeps running in the notification area, optional Windows autostart

## Requirements

- Windows 10/11 (autostart, temperatures and the program file are Windows-specific)
- A Divoom Times Gate on the same network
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

Closing or minimizing moves the app to the notification area (bottom right); quit it via **Quit** in the icon's menu.
Settings are stored in `config.json` (installed app: in `%APPDATA%MightY's Times Gate`, from source: in the project folder).

## Included widgets

| Widget | Content |
| --- | --- |
| Clock | time, date, calendar week – theme *Simple* or *Cyberpunk* |
| System | CPU and RAM usage |
| Temperature | CPU and GPU temperature, GPU fan and power draw |
| System + Temperature | RAM, CPU, CPU °C and GPU °C as vertical bars |
| Git Repo | local repository: name, last commit, commit time, outgoing and incoming commits |
| Feed Reader | the latest 9 headlines of an Atom or RSS feed (RSS 0.91/0.92/1.0/2.0, Atom 1.0), 3 per page, animated page changes |
| Claude Status | project, current step and activity of Claude Code |
| Claude NPC | animated character for each Claude state (GIFs in `widgets/claude-npc/`) |
| Claude NPC (pixel) | the same idea, drawn entirely in code |
| Text | simplest example: fixed text |
| Image, GIF and video file | built in: pick a file, drag the crop region in the preview, mouse wheel zooms |

Many widgets offer the themes *Cyberpunk* (default) and *Simple*.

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

### Animation

Instead of `draw`, the widget provides an endless loop per state. On every state change the matching loop is sent to the device as a GIF:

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
| `fetchText(url)`, `fetchJson(url)` | web requests without CORS restrictions, character set is detected |
| `wrap(text, width)` | wrap text into lines |

## Claude Code integration

The app listens on `127.0.0.1:47800`. Claude Code hooks report every step there. Turn them on with
**Claude Code hooks** in the menu of the notification-area icon, or from source with

```powershell
npm run install-hooks
```

This adds the hooks to `~/.claude/settings.json` (a backup is stored next to it); unchecking the menu entry or
`npm run uninstall-hooks` removes them again. They apply to newly started Claude sessions. The status is used by the
Claude widgets and the ambient light.

## Ambient light

The **Light** row controls the Times Gate's side RGB lighting: on/off, color, brightness, effect (0–11) and
automatic color cycling. On first start the app takes over the device's current setting.

With **follows Claude** the light shows the Claude status with its own color per state
(thinking, reading, coding, waiting, done). Without activity it returns to the fixed color after two minutes.

## Autostart

In the menu of the notification-area icon, **Start with Windows** turns on autostart. The app
creates a shortcut in the startup folder (`shell:startup`) and starts without a window at login. From source, run
`npm run build` (or `npm start`) once beforehand.

From source without autostart, the app can be started independently of a terminal like this:

```powershell
Start-Process ".\node_modules\electron\dist\electron.exe" -ArgumentList '"."'
```

## Device API (Times Gate)

Divoom has not published official API documentation for the Times Gate. These commands were determined on the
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
- Commands need about 500 ms between them; parallel uploads make the device hang.
- Within a GIF, the device plays all frames at the same pace.

## Project structure

```
src/main/        main process: device, media server, Claude status, light, tray, autostart
src/renderer/    interface and widget runtime
src/preload.ts   bridge between interface and main process
widgets/         widgets (loaded at runtime)
scripts/         temperature query, Claude hooks, program file
assets/          app icon
```

## License

[MIT](LICENSE). "Divoom" and "Times Gate" are trademarks of Divoom; this project is not affiliated with Divoom.
