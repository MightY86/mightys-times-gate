// Load and temperatures as four vertical bars: RAM | CPU | CPU °C | GPU °C.
// Without LibreHardwareMonitor the CPU temperature is only an ACPI approximation; "CPU*" is shown below it then.
const CYAN = '#00f0ff';
const PINK = '#ff2a6d';
const YELLOW = '#fcee0a';
const GREEN = '#39ff14';
const VIOLET = '#b96bff';
const DIM = '#5a6b7a';

function glow(g, color, blur) {
  g.shadowColor = color;
  g.shadowBlur = blur;
}

/** The four columns: fraction 0..1 for the bar, text above it, color per segment. */
function columns(ctx, t) {
  const warm = Number(ctx.options.warm) || 70;
  const hot = Number(ctx.options.heiss) || 85;
  const load = (v) => (v >= 0.9 ? PINK : v >= 0.7 ? YELLOW : null);
  const heat = (deg) => (deg >= hot ? PINK : deg >= warm ? YELLOW : null);
  const ram = ctx.sys.memUsed / ctx.sys.memTotal;
  const cpu = ctx.sys.cpu;
  const temp = (label, deg, base) => ({
    label,
    text: deg == null ? '–' : `${Math.round(deg)}°`,
    value: deg == null ? null : (deg - 20) / 80, // bar spans 20 to 100 °C
    color: (p) => heat(20 + p * 80) ?? base,
    now: deg == null ? DIM : heat(deg) ?? base,
  });
  return [
    { label: 'RAM', text: `${Math.round(ram * 100)}%`, value: ram, color: (p) => load(p) ?? VIOLET, now: load(ram) ?? VIOLET },
    { label: 'CPU', text: `${Math.round(cpu * 100)}%`, value: cpu, color: (p) => load(p) ?? CYAN, now: load(cpu) ?? CYAN },
    temp(t.cpuSource === 'acpi' ? 'CPU°*' : 'CPU°', t.cpu, CYAN),
    temp('GPU°', t.gpu, GREEN),
  ];
}

function bars(g, ctx, cols, neon) {
  const f = ctx.font;
  const n = 12;          // segments per bar
  const top = 40;        // top edge of the bar
  const colW = 28;
  cols.forEach((c, i) => {
    const cx = 8 + i * colW + colW / 2;
    g.textAlign = 'center';
    g.textBaseline = 'top';
    g.fillStyle = c.now;
    g.font = `bold 11px "${f}"`;
    if (neon && c.value != null) glow(g, c.now, 5);
    g.fillText(c.text, cx, 24);
    glow(g, 'transparent', 0);

    const lit = c.value == null ? 0 : Math.max(1, Math.min(n, Math.round(c.value * n)));
    for (let k = 0; k < n; k++) {
      const on = k < lit;
      g.fillStyle = on ? c.color((k + 1) / n) : neon ? '#16202a' : '#24262d';
      if (neon && on && k === lit - 1) glow(g, g.fillStyle, 6);
      g.fillRect(cx - 8, top + (n - 1 - k) * 5, 16, 4);
      glow(g, 'transparent', 0);
    }

    g.fillStyle = neon ? DIM : '#9a9ca5';
    g.font = `bold 9px "${f}"`;
    g.fillText(c.label, cx, 104);
  });
}

function cyberpunk(g, ctx, t) {
  const f = ctx.font;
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

  // Header: yellow label, lamp on the right (pink as soon as any column is pink, otherwise yellow/green)
  const cols = columns(ctx, t);
  g.fillStyle = YELLOW;
  g.beginPath();
  g.moveTo(6, 6); g.lineTo(74, 6); g.lineTo(82, 14); g.lineTo(82, 19); g.lineTo(6, 19); g.closePath();
  g.fill();
  g.fillStyle = '#000';
  g.font = `bold 10px "${f}"`;
  g.fillText('> SYSTEM', 9, 7);
  const states = cols.map((c) => c.now);
  g.fillStyle = states.includes(PINK) ? PINK : states.includes(YELLOW) ? YELLOW : GREEN;
  glow(g, g.fillStyle, 6);
  g.fillRect(112, 8, 8, 8);
  glow(g, 'transparent', 0);

  bars(g, ctx, cols, true);

  // Scanlines
  g.fillStyle = 'rgba(0,0,0,0.22)';
  for (let y = 0; y < 128; y += 3) g.fillRect(0, y, 128, 1);
}

export default {
  name: { en: 'System + Temperature', de: 'System + Temperatur' },
  interval: 3000,
  sendGap: 5000,
  options: { theme: 'Cyberpunk', warm: 70, heiss: 85 },
  choices: { theme: ['Simple', 'Cyberpunk'] },
  labels: { theme: 'Theme', warm: { en: 'Warm from (°C)', de: 'Warm ab (°C)' }, heiss: { en: 'Hot from (°C)', de: 'Heiß ab (°C)' } },

  async draw(g, ctx) {
    const t = await ctx.temps();
    if (ctx.options.theme === 'Simple') bars(g, ctx, columns(ctx, t), false);
    else cyberpunk(g, ctx, t);
  },
};
