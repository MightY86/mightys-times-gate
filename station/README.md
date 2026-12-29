# Times Gate station (ESP32)

Firmware for an ESP32 board that keeps the five screens of a Divoom Times Gate 2 supplied while the PC is off.
It works together with the app (see [ESP32 station](../README.md#esp32-station-optional) in the main README), but
also on its own via its web page.

Runs on any classic **ESP32 with at least 4 MB flash**. Two builds (`platformio.ini`):

| Build | Board |
| --- | --- |
| `tdisplay` | LilyGO TTGO T-Display: shows the station's state on its 1.14" display, two buttons |
| `esp32` | any other ESP32 board (e.g. ESP32 DevKit / WROOM-32), no display, BOOT button |

The partition table is chosen by flash size: `partitions-4mb.csv` (about 2 MB for content), `partitions-8mb.csv`
(about 5 MB), `partitions-16mb.csv` (about 10 MB, room for two firmware slots).

## Install

Easiest from the app: tick **ESP32 station**, then **Install …** in the Station row (see the
[main README](../README.md#esp32-station-optional)). The app detects the chip and flash size, writes the matching
firmware and partition table over USB and sets up the WiFi over the same cable.

For development, with [PlatformIO](https://platformio.org/) in this folder:

```powershell
pio run -e tdisplay -t upload --upload-port COM4
```

Replace `COM4` with the board's port (`-e esp32` for boards without a display; the 4 MB layout then). On first
start without saved WiFi the board opens the WiFi network **TimesGate-Setup**: connect to it and choose your WiFi,
or hold the BOOT button for 3 seconds and press the router's WPS button.
Afterwards the board is reachable as `http://timesgate.local/` (or by its IP address). Holding the BOOT button (left
on the T-Display) for 8 seconds forgets the WiFi settings.

`npm run station:firmware` in the repository builds both firmwares and puts them with the partition tables into
`station/firmware/`, which the app's installer uses (`npm run dist` does this before packaging).

## USB commands

At 115200 baud, one command per line (used by the app's installer):

| Command | Answer |
| --- | --- |
| `?` | `TGS {"fw","board","wifi","ssid","ip"}` |
| `SCAN` | `TGS-NETS ["network", …]` |
| `WIFI {"ssid":"…","pass":"…"}` | `TGS-WIFI {"ok","ip","ssid"}` – connects and keeps the settings |
| `WPS` | `TGS-WIFI {"ok","ip","ssid"}` – WPS push button: waits up to 2 minutes for the router's WPS button, keeps the settings; without an answer it returns to the previous network |

## How it works

- Images (JPEG 128×128) are sent to the Times Gate directly; animations (GIF) are downloaded by the Times Gate from the
  board itself. The station waits for the command reply and the complete GIF transfer to the configured Times Gate.
  It allows 30 seconds for the download after the reply and two seconds for playback to start after the transfer.
  If a transfer fails, the station checks the Times Gate every five seconds until it responds. Other screens can
  then continue while the affected screen waits at least 15 seconds before retrying with its latest content.
- **PC mode:** the app calls `/hello` every 15 seconds. The station finishes any active transfer, reporting
  `busy` until it is done, and leaves subsequent updates to the app.
- **Idle mode:** without `/hello` for the time the app asked for (60 s), or after `/bye`, the station supplies every
  screen that has a file assigned. Screens without one are left alone.
- **Live widgets** (`.tgt` files from the app): building blocks of a widget – background, characters with color and
  glow, image variants, overlay. The station puts the current image together once a minute, encodes it as JPEG and
  sends it (format described in `src/template.cpp`). The time comes from the internet (NTP), the time zone from the app.
  Data sources in the file (RSS/Atom feeds, JSON such as the GitHub API, reachability of a website) are fetched by
  the station itself in idle mode, one at a time between two images. HTTPS certificates are not checked.
  Feeds can page: a new image every few seconds.
- **Settings from the app** (`POST /settings`): night mode with its time spans per weekday, ambient light with the
  agent colors, time zone, brightness of the screens and of the station's display. Kept in `/settings.json`.
- **Night mode** (idle mode): screens off or dimmed and the light off at the set times; nothing is sent meanwhile,
  everything again at the end. The station's own display goes dark (or dims) as well.
- **Ambient light** (idle mode): the app's fixed light, or the color of the agent state reported with `/mood`.
- After a restart the station waits 20 seconds for a running app before it supplies anything.
- It checks the Times Gate every minute and supplies all screens again after the device was off.

Buttons on the T-Display: right = supply all screens again; left short = brightness of the Times Gate's screens,
left long (1 s) = brightness of the station's display (100 → 50 → 20 → 5 → off), hold 8 s = forget WiFi.
Other boards: BOOT = supply all screens again (hold 8 s = forget WiFi).

## HTTP API (port 80)

| Request | Purpose |
| --- | --- |
| `GET /` | web page |
| `GET /status` | state as JSON (mode, firmware version and board, settings version, night, agent mood, display brightness, Times Gate, screens, data sources of live widgets, files, free memory) |
| `POST /settings` | settings from the app as JSON: `{v, bright, display, night: {on, rules: [{d, f, t}], screens, dim, light}, light: {…}, tz}` (`d` = weekdays as bits, bit 0 = Sunday; `f`/`t` = minutes since midnight) |
| `GET /mood?m=<state>` | agent state for the ambient light: `thinking`, `reading`, `coding`, `waiting`, `done`, empty = none |
| `GET /hello?ttl=60&gate=<ip>&pic=<n>` | heartbeat of the app: PC mode for `ttl` seconds; optionally the Times Gate's address and the app's last image number (the device ignores lower numbers). Answer `{"mode","was","busy","cfg"}` (`cfg` = version of the settings the station has) |
| `GET /bye` | the app quits: idle mode right away |
| `GET /gate?ip=<ip>` | set the Times Gate's address |
| `GET /scan` | search the local network for the Times Gate |
| `GET /assign?lcd=0..4&f=<file>` | assign a stored file to a screen (empty `f` = leave the screen alone) |
| `POST /upload[?lcd=0..4]` | upload a `.jpg`, `.gif` or `.tgt` (form field `file`); with `lcd` it is assigned right away and the file assigned before is deleted |
| `GET /delete?f=<file>` | delete a file |
| `GET /resend` | supply all screens again |
| `GET /brightness?v=0..100` | brightness of the Times Gate (sent in idle mode) |
| `GET /m/<file>` | serve a stored file (used by the Times Gate) |
| `GET /render?f=<file>.tgt` | the current image of a live widget as JPEG |
