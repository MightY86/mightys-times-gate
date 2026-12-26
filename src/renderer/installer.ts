// Installer for the optional ESP32 station: writes the firmware to a board on USB (Web Serial with esptool-js from
// Espressif) and then gives the station the WiFi settings over the same cable (commands: see station/src/main.cpp).
// Loaded after renderer.js; uses its globals (api, $, ui, config).

interface FirmwarePackage {
  manifest: {
    version: string;
    chip: string;
    boards: { id: string; name: string }[];
    layouts: Record<string, string>;
    parts: { address: number; file: string }[];
  };
  files: Record<string, Uint8Array>;
}

/** The parts of Web Serial used here. */
interface SerialPort {
  readable: ReadableStream<Uint8Array> | null;
  writable: WritableStream<Uint8Array> | null;
  open(options: { baudRate: number }): Promise<void>;
  close(): Promise<void>;
  setSignals(signals: { dataTerminalReady?: boolean; requestToSend?: boolean }): Promise<void>;
}
interface Serial {
  requestPort(): Promise<SerialPort>;
}

const STATION_HOST = 'timesgate.local';
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Text lines from the station over USB. */
class SerialLines {
  private lines: string[] = [];
  private reader?: ReadableStreamDefaultReader<Uint8Array>;
  private done?: Promise<void>;

  constructor(private port: SerialPort) {}

  start(): void {
    const decoder = new TextDecoder();
    let buf = '';
    const reader = this.port.readable!.getReader();
    this.reader = reader;
    this.done = (async () => {
      try {
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          buf += decoder.decode(value, { stream: true });
          let i;
          while ((i = buf.indexOf('\n')) >= 0) {
            this.lines.push(buf.slice(0, i).replace(/\r$/, ''));
            buf = buf.slice(i + 1);
          }
        }
      } catch {
        // port closed
      } finally {
        reader.releaseLock();
      }
    })();
  }

  async send(line: string): Promise<void> {
    const writer = this.port.writable!.getWriter();
    try {
      await writer.write(new TextEncoder().encode(line + '\n'));
    } finally {
      writer.releaseLock();
    }
  }

  /** Waits for a line starting with prefix + space and returns the JSON after it; resend repeats the command. */
  async answer(prefix: string, timeoutMs: number, resend?: { line: string; everyMs: number }): Promise<any> {
    const until = Date.now() + timeoutMs;
    let next = 0;
    while (Date.now() < until) {
      if (resend && Date.now() >= next) {
        next = Date.now() + resend.everyMs;
        await this.send(resend.line);
      }
      const i = this.lines.findIndex((l) => l.startsWith(prefix + ' '));
      if (i >= 0) {
        const line = this.lines[i];
        this.lines.splice(0, i + 1);
        try {
          return JSON.parse(line.slice(prefix.length + 1));
        } catch {
          continue;
        }
      }
      await wait(100);
    }
    return null;
  }

  async close(): Promise<void> {
    await this.reader?.cancel().catch(() => undefined);
    await this.done;
    await this.port.close().catch(() => undefined);
  }
}

function setupInstaller(): void {
  const dialog = $<HTMLDialogElement>('installer');
  const log = $('instLog');
  const progress = $<HTMLProgressElement>('instProgress');
  const board = $<HTMLSelectElement>('instBoard');
  const portRow = $('instPortRow');
  const portSelect = $<HTMLSelectElement>('instPort');
  const wifiRow = $('instWifiRow');
  const ssid = $<HTMLSelectElement>('instSsid');
  const pass = $<HTMLInputElement>('instPass');
  const start = $<HTMLButtonElement>('instStart');
  let flash = true;
  let busy = false;
  let lines: SerialLines | undefined;
  let wifiChosen: ((v: { ssid: string; pass: string } | { wps: true } | null) => void) | undefined;
  let pcSaved: string[] = [];
  const fromPc = $<HTMLButtonElement>('instFromPc');

  const say = (text: string) => {
    log.textContent += text + '\n';
    log.scrollTop = log.scrollHeight;
  };

  // The main process asks which port the window may use
  api.on('serialPorts', (ports: { id: string; name: string; port: string }[]) => {
    if (!ports.length) {
      say(ui('instNoPorts'));
      api.serialChoose('');
      return;
    }
    portSelect.innerHTML = '';
    for (const p of ports) portSelect.add(new Option(`${p.port} – ${p.name}`, p.id));
    say(ui('instChoosePort'));
    portRow.hidden = false;
  });
  $('instPortOk').addEventListener('click', () => {
    portRow.hidden = true;
    api.serialChoose(portSelect.value);
  });
  $('instWifiOk').addEventListener('click', () => {
    if (!ssid.value) return;
    wifiRow.hidden = true;
    wifiChosen?.({ ssid: ssid.value, pass: pass.value });
  });
  // Network saved on this PC: take its password from Windows (Windows asks for administrator rights)
  const showFromPc = () => { fromPc.hidden = !pcSaved.includes(ssid.value); };
  ssid.addEventListener('change', showFromPc);
  fromPc.addEventListener('click', async () => {
    fromPc.disabled = true;
    say(ui('instFromPcAsk'));
    const res: { pass?: string; error?: string } = await api.pcPassword(ssid.value);
    fromPc.disabled = false;
    if (res.pass === undefined) return say(ui('instFromPcFailed'));
    pass.value = res.pass;
    $('instWifiOk').click();
  });
  // WPS: the router hands over network and password when its WPS button is pressed
  $('instWps').addEventListener('click', () => {
    wifiRow.hidden = true;
    wifiChosen?.({ wps: true });
  });

  const open = (install: boolean) => {
    flash = install;
    $('instTitle').textContent = ui(install ? 'instTitleInstall' : 'instTitleWifi');
    $('instIntro').textContent = ui(install ? 'instIntroInstall' : 'instIntroWifi');
    $('instBoardRow').hidden = !install;
    board.innerHTML = '';
    board.add(new Option(ui('instBoardTdisplay'), 'tdisplay'));
    board.add(new Option(ui('instBoardEsp32'), 'esp32'));
    start.textContent = ui(install ? 'instStart' : 'instStartWifi');
    start.title = ui(install ? 'instStartTitle' : 'instStartWifiTitle');
    start.disabled = false;
    log.textContent = '';
    progress.hidden = true;
    portRow.hidden = true;
    wifiRow.hidden = true;
    pass.value = '';
    dialog.showModal();
  };
  $('stationInstall').addEventListener('click', () => open(true));
  $('stationWifi').addEventListener('click', () => open(false));
  const update = $<HTMLButtonElement>('stationUpdate');
  const ota = $<HTMLDialogElement>('otaDialog');
  const status = $('otaStatus');
  const otaClose = $<HTMLButtonElement>('otaClose');
  let version = '';
  ota.addEventListener('cancel', e => {
    if (update.disabled) e.preventDefault();
  });
  api.on('otaProgress', (event: { phase: 'upload' | 'restart'; version: string }) => {
    if (!update.disabled) return;
    version = event.version;
    status.textContent = ui(event.phase === 'upload' ? 'otaUpload' : 'otaRestart', version);
  });
  update.addEventListener('click', async () => {
    const labels: Record<string, UiKey> = {
      usb: 'otaUsb', pair: 'otaPair', current: 'otaCurrent', updated: 'otaUpdated',
      reboot: 'otaReboot', busy: 'otaBusy', failed: 'otaFailed',
    };
    version = '';
    status.className = '';
    otaClose.disabled = update.disabled = true;
    $('otaProgress').hidden = $('otaPower').hidden = false;
    status.textContent = ui('otaWorking');
    ota.showModal();
    try {
      const result = await api.stationUpdate();
      if (result === 'cancel') return ota.close();
      status.className = result === 'updated' || result === 'current' ? 'success' : 'warning';
      status.textContent = ui(labels[result] ?? 'otaFailed', version);
    } catch {
      status.className = 'warning';
      status.textContent = ui('otaFailed');
    } finally {
      $('otaProgress').hidden = $('otaPower').hidden = true;
      otaClose.disabled = update.disabled = false;
      if (ota.open) otaClose.focus();
    }
  });
  const close = async () => {
    if (portRow.hidden === false) api.serialChoose('');
    wifiChosen?.(null);
    await lines?.close();
    lines = undefined;
    dialog.close();
  };
  $('instClose').addEventListener('click', () => { close(); });
  dialog.addEventListener('cancel', (e) => {
    e.preventDefault();
    close();
  });

  start.addEventListener('click', async () => {
    if (busy) return;
    busy = true;
    start.disabled = true;
    log.textContent = '';
    try {
      await run();
    } catch (e: any) {
      say(ui('instError', e?.message ?? String(e)));
    } finally {
      busy = false;
      start.disabled = false;
      await lines?.close();
      lines = undefined;
    }
  });

  async function run(): Promise<void> {
    const serial = (navigator as any).serial as Serial | undefined;
    if (!serial) return say(ui('instNoSerial'));
    let fw: FirmwarePackage | null = null;
    if (flash) {
      fw = await api.stationFirmware();
      if (!fw) return say(ui('instNoFirmware'));
    }
    let port: SerialPort;
    try {
      port = await serial.requestPort();
    } catch {
      return; // no port chosen
    }

    if (fw) {
      const url = '../../node_modules/esptool-js/bundle.js';
      const { ESPLoader, Transport } = await import(url);
      say(ui('instConnecting'));
      const transport = new Transport(port, false);
      const loader = new ESPLoader({
        transport, baudrate: 460800,
        terminal: { clean() {}, write() {}, writeLine(text: string) { console.log('[esptool]', text); } },
      });
      try {
        const chip: string = await loader.main();
        const size: string = (await loader.detectFlashSize()) ?? '?';
        say(ui('instChip', chip, size));
        if (loader.chip.CHIP_NAME !== fw.manifest.chip) return say(ui('instWrongChip', loader.chip.CHIP_NAME));
        const mb = parseInt(size, 10) || 0;
        if (mb < 4) return say(ui('instSmallFlash', size));
        const layout = mb >= 16 ? '16MB' : mb >= 8 ? '8MB' : '4MB';
        const fileArray = fw.manifest.parts.map((p) => {
          const name = p.file.replace('{board}', board.value).replace('{layout}', fw!.manifest.layouts[layout]);
          return { address: p.address, data: new Uint8Array(fw!.files[name]) };
        });
        const total = fileArray.reduce((n, f) => n + f.data.length, 0);
        const before = fileArray.map((_, i) => fileArray.slice(0, i).reduce((n, f) => n + f.data.length, 0));
        say(ui('instWriting', fw.manifest.version));
        progress.hidden = false;
        progress.value = 0;
        await loader.writeFlash({
          fileArray, flashMode: 'keep', flashFreq: 'keep', flashSize: size, eraseAll: false, compress: true,
          reportProgress: (i: number, written: number, n: number) => {
            progress.value = Math.round(((before[i] + (written / n) * fileArray[i].data.length) / total) * 100);
          },
        });
        progress.value = 100;
        await loader.after('hard_reset');
        say(ui('instWritten'));
      } finally {
        await transport.disconnect().catch(() => undefined);
      }
    }

    // Talk to the station firmware
    // Restart the board (RTS pulls EN low): after flashing the port can leave it in reset
    await port.open({ baudRate: 115200 });
    await port.setSignals({ dataTerminalReady: false, requestToSend: true }).catch(() => undefined);
    await wait(150);
    await port.setSignals({ dataTerminalReady: false, requestToSend: false }).catch(() => undefined);
    lines = new SerialLines(port);
    lines.start();
    say(ui('instWaiting'));
    const info = await lines.answer('TGS', fw ? 150000 : 45000, { line: '?', everyMs: 2000 });
    if (!info) return say(ui('instNoAnswer'));
    say(ui('instFound', info.fw, info.board));
    if (info.ota || info.pair) {
      const pair = await lines.answer('TGS-PAIR', 10000, { line: 'PAIR', everyMs: 2000 });
      const saved = pair && await api.stationPair(pair.id, pair.key).catch(() => false);
      say(ui(saved ? 'otaPaired' : 'otaPair'));
    }
    if (info.wifi && fw) return done(info.ssid, info.ip);

    for (;;) {
      say(ui('instScanning'));
      const nets: string[] = (await lines.answer('TGS-NETS', 20000, { line: 'SCAN', everyMs: 20000 })) ?? [];
      ssid.innerHTML = '';
      for (const n of nets) ssid.add(new Option(n, n));
      const pc: { current: string; saved: string[] } = await api.pcNetworks().catch(() => ({ current: '', saved: [] }));
      pcSaved = pc.saved;
      if (info.ssid && nets.includes(info.ssid)) ssid.value = info.ssid;
      else if (pc.current && nets.includes(pc.current)) ssid.value = pc.current;
      else { const known = nets.find((n) => pc.saved.includes(n)); if (known) ssid.value = known; }
      showFromPc();
      say(ui('instChooseWifi'));
      if (!info.wifi) say(ui('instHotspot'));
      wifiRow.hidden = false;
      pass.focus();
      const choice = await new Promise<{ ssid: string; pass: string } | { wps: true } | null>((r) => (wifiChosen = r));
      wifiChosen = undefined;
      if (!choice) return;
      if ('wps' in choice) {
        say(ui('instWpsPress'));
        const res = await lines.answer('TGS-WIFI', 150000, { line: 'WPS', everyMs: 300000 });
        if (res?.ok) return done(res.ssid, res.ip);
        say(ui('instWpsFailed'));
        continue;
      }
      say(`${ui('instConnecting')} (${choice.ssid})`);
      const res = await lines.answer('TGS-WIFI', 30000, { line: 'WIFI ' + JSON.stringify(choice), everyMs: 60000 });
      if (res?.ok) return done(choice.ssid, res.ip);
      say(ui('instWifiFailed'));
    }
  }

  function done(network: string, ip: string): void {
    say(ui('instOnline', network, `${STATION_HOST} (${ip})`));
    (window as any).stationInstalled?.(STATION_HOST);
  }
}

setupInstaller();
