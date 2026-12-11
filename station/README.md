# Times Gate station (ESP32)

Firmware for an ESP32 board that keeps the five screens of a Divoom Times Gate 2 supplied while the PC is off.
It works together with the app (see [ESP32 station](../README.md#esp32-station-optional) in the main README), but
also on its own via its web page.

Developed for a **LilyGO TTGO T-Display** (ESP32, 16 MB flash, 1.14" display). Other ESP32 boards with 16 MB flash
work after adjusting the display pins in `platformio.ini`; with less flash, shrink the `spiffs` partition in
`partitions.csv`.

## Build and flash

With [PlatformIO](https://platformio.org/) (CLI or the VS Code extension), in this folder:

```powershell
pio run -t upload --upload-port COM4
```

Replace `COM4` with the board's port. On first start the board opens the WiFi network **TimesGate-Setup**: connect
to it and choose your WiFi. Afterwards the board is reachable as `http://timesgate.local/` (or by its IP address,
shown on its display). Holding the left button for 3 seconds forgets the WiFi settings.

## How it works

- Images (JPEG 128×128) are sent to the Times Gate directly; animations (GIF) are downloaded by the Times Gate from the
  board itself.
- **PC mode:** the app calls `/hello` every 15 seconds. The station sends nothing to the Times Gate meanwhile.
- **Idle mode:** without `/hello` for the time the app asked for (60 s), or after `/bye`, the station supplies every
  screen that has a file assigned. Screens without one are left alone.
- **Live widgets** (`.tgt` files from the app): building blocks of a widget – background, characters with color and
  glow, image variants, overlay. The station puts the current image together once a minute, encodes it as JPEG and
  sends it (format described in `src/template.cpp`). The time comes from the internet (NTP), the time zone from the app.
  Data sources in the file (RSS/Atom feeds, JSON such as the GitHub API, reachability of a website) are fetched by
  the station itself in idle mode, one at a time between two images. HTTPS certificates are not checked.
  Feeds can page: a new image every few seconds.
- After a restart the station waits 20 seconds for a running app before it supplies anything.
- It checks the Times Gate every minute and supplies all screens again after the device was off.

Buttons: right = supply all screens again, left = cycle brightness (hold 3 s = forget WiFi).

## HTTP API (port 80)

| Request | Purpose |
| --- | --- |
| `GET /` | web page |
| `GET /status` | state as JSON (mode, Times Gate, screens, data sources of live widgets, files, free memory) |
| `GET /hello?ttl=60&gate=<ip>&pic=<n>` | heartbeat of the app: PC mode for `ttl` seconds; optionally the Times Gate's address and the app's last image number (the device ignores lower numbers). Answer `{"mode","was","busy"}` |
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
