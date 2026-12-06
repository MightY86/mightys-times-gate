// CPU and GPU temperature. GPU comes from nvidia-smi; CPU from LibreHardwareMonitor if it is running,
// otherwise from the mainboard's ACPI thermal zone (then "ACPI" is shown – that is not the core temperature).
const CYAN = '#00f0ff';
const PINK = '#ff2a6d';
const YELLOW = '#fcee0a';
const GREEN = '#39ff14';
const DIM = '#5a6b7a';

const heat = (t, warm, hot) => (t == null ? DIM : t >= hot ? PINK : t >= warm ? YELLOW : CYAN);
const show = (t) => (t == null ? '–' : `${Math.round(t)} °C`);

function glow(g, color, blur) {
  g.shadowColor = color;
  g.shadowBlur = blur;
}

function simple(g, ctx, t) {
  const row = (label, value, y) => {
    g.textBaseline = 'top';
    g.textAlign = 'left';
    g.fillStyle = '#9a9ca5';
    g.font = `13px "${ctx.font}"`;
    g.fillText(label, 6, y + 8);
    g.textAlign = 'right';
    g.fillStyle = value == null ? '#666a75' : value >= ctx.options.heiss ? '#ff5a5a' : value >= ctx.options.warm ? '#f0a030' : '#fff';
    g.font = `bold 30px "${ctx.font}"`;
    g.fillText(show(value), 122, y);
  };
  row(t.cpuSource === 'acpi' ? 'CPU*' : 'CPU', t.cpu, 20);
  row('GPU', t.gpu, 72);
}

function cyberpunk(g, ctx, t) {
  const f = ctx.font;
  const warm = Number(ctx.options.warm) || 70;
  const hot = Number(ctx.options.heiss) || 85;
  g.textBaseline = 'top';
  g.textAlign = 'left';

  // Background: dark gradient with grid
  const bg = g.createLinearGradient(0, 0, 128, 128);
  bg.addColorStop(0, '#0a0514');
  bg.addColorStop(1, '#03101a');
  g.fillStyle = bg;
  g.fillRect(0, 0, 128, 128);
  g.fillStyle = 'rgba(0,240,255,0.06)';
  for (let x = 0; x < 128; x += 16) g.fillRect(x, 0, 1, 128);
  for (let y = 0; y < 128; y += 16) g.fillRect(0, y, 128, 1);

  // Frame with beveled corners
  g.strokeStyle = CYAN;
  g.lineWidth = 1;
  glow(g, CYAN, 6);
  g.beginPath();
  g.moveTo(10.5, 1.5); g.lineTo(126.5, 1.5); g.lineTo(126.5, 117.5); g.lineTo(117.5, 126.5);
  g.lineTo(1.5, 126.5); g.lineTo(1.5, 10.5); g.closePath();
  g.stroke();
  glow(g, 'transparent', 0);

  // Header: yellow label, lamp on the right based on the hotter of the two values
  g.fillStyle = YELLOW;
  g.beginPath();
  g.moveTo(6, 6); g.lineTo(74, 6); g.lineTo(82, 14); g.lineTo(82, 19); g.lineTo(6, 19); g.closePath();
  g.fill();
  g.fillStyle = '#000';
  g.font = `bold 10px "${f}"`;
  g.fillText('> TEMP', 9, 7);
  const peak = Math.max(t.cpu ?? -1, t.gpu ?? -1);
  g.fillStyle = peak < 0 ? DIM : peak >= hot ? PINK : peak >= warm ? YELLOW : GREEN;
  glow(g, g.fillStyle, 6);
  g.fillRect(112, 8, 8, 8);
  glow(g, 'transparent', 0);

  // Value with a segmented bar from 20 to 100 °C; segments turn yellow from "warm" and pink from "heiss"
  const bar = (label, value, y) => {
    const color = heat(value, warm, hot);
    g.textAlign = 'left';
    g.fillStyle = DIM;
    g.font = `bold 10px "${f}"`;
    g.fillText(label, 8, y + 3);
    g.textAlign = 'right';
    g.fillStyle = color;
    g.font = `bold 15px "${f}"`;
    if (value != null) glow(g, color, 6);
    g.fillText(show(value), 120, y - 2);
    glow(g, 'transparent', 0);
    const n = 19;
    const lit = value == null ? 0 : Math.max(1, Math.min(n, Math.round(((value - 20) / 80) * n)));
    for (let i = 0; i < n; i++) {
      const at = 20 + ((i + 1) / n) * 80; // temperature this segment represents
      const on = i < lit;
      g.fillStyle = on ? heat(at, warm, hot) : '#16202a';
      if (on && i === lit - 1) glow(g, g.fillStyle, 6);
      g.fillRect(8 + i * 6, y + 17, 4, 12);
      glow(g, 'transparent', 0);
    }
  };
  bar(t.cpuSource === 'acpi' ? 'CPU (ACPI)' : 'CPU', t.cpu, 26);
  bar('GPU', t.gpu, 63);

  // Footer: GPU fan and power draw
  const parts = [];
  if (t.gpuFan != null) parts.push(`${ctx.t({ en: 'Fan', de: 'Lüfter' })} ${Math.round(t.gpuFan)} %`);
  if (t.gpuPower != null) parts.push(`${Math.round(t.gpuPower)} W`);
  g.textAlign = 'left';
  g.fillStyle = DIM;
  g.font = `10px "${f}"`;
  g.fillText(`// ${parts.join(' · ') || ctx.t({ en: 'no GPU data', de: 'keine GPU-Daten' })}`, 8, 102);

  // Scanlines
  g.fillStyle = 'rgba(0,0,0,0.22)';
  for (let y = 0; y < 128; y += 3) g.fillRect(0, y, 128, 1);
}

export default {
  name: { en: 'Temperature', de: 'Temperatur' },
  interval: 3000,
  sendGap: 5000,
  options: { theme: 'Cyberpunk', warm: 70, heiss: 85 },
  choices: { theme: ['Simple', 'Cyberpunk'] },
  labels: { theme: 'Theme', warm: { en: 'Warm from (°C)', de: 'Warm ab (°C)' }, heiss: { en: 'Hot from (°C)', de: 'Heiß ab (°C)' } },

  async draw(g, ctx) {
    const t = await ctx.temps();
    if (ctx.options.theme === 'Simple') simple(g, ctx, t);
    else cyberpunk(g, ctx, t);
  },
};
