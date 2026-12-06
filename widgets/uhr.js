// Clock with selectable theme: "Simple" (plain, configurable color) and "Cyberpunk" (neon on a dark grid).
const CYAN = '#00f0ff';
const PINK = '#ff2a6d';
const YELLOW = '#fcee0a';
const DIM = '#5a6b7a';
const pad = (n) => String(n).padStart(2, '0');

function glow(g, color, blur) {
  g.shadowColor = color;
  g.shadowBlur = blur;
}

/** ISO calendar week */
function week(d) {
  const t = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
  t.setUTCDate(t.getUTCDate() + 4 - (t.getUTCDay() || 7));
  return Math.ceil(((t - Date.UTC(t.getUTCFullYear(), 0, 1)) / 86400000 + 1) / 7);
}

function simple(g, ctx) {
  const d = ctx.now;
  g.textAlign = 'center';
  g.textBaseline = 'middle';

  g.fillStyle = ctx.options.farbe;
  g.font = `bold 44px "${ctx.font}"`;
  g.fillText(`${pad(d.getHours())}:${pad(d.getMinutes())}`, 64, 52);

  g.fillStyle = '#9a9ca5';
  g.font = `15px "${ctx.font}"`;
  g.fillText(d.toLocaleDateString(ctx.locale, { weekday: 'short', day: '2-digit', month: '2-digit' }), 64, 92);

  if (ctx.options.sekunden) {
    g.fillStyle = ctx.options.farbe;
    g.fillRect(0, 124, (128 * d.getSeconds()) / 59, 4);
  }
}

function cyberpunk(g, ctx) {
  const d = ctx.now;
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

  // Header: yellow label with the weekday, calendar week on the right
  g.fillStyle = YELLOW;
  g.beginPath();
  g.moveTo(6, 6); g.lineTo(74, 6); g.lineTo(82, 14); g.lineTo(82, 19); g.lineTo(6, 19); g.closePath();
  g.fill();
  g.fillStyle = '#000';
  g.font = `bold 10px "${f}"`;
  g.fillText(`> ${d.toLocaleDateString(ctx.locale, { weekday: 'long' })}`.toUpperCase(), 9, 7);
  g.fillStyle = DIM;
  g.font = `bold 9px "${f}"`;
  g.textAlign = 'right';
  g.fillText(`${ctx.t({ en: 'WK', de: 'KW' })} ${week(d)}`, 121, 8);

  // Time: digits in cyan, colon in pink
  const hh = pad(d.getHours());
  const mm = pad(d.getMinutes());
  let px = 42;
  g.font = `bold ${px}px "${f}"`;
  while (px > 20 && g.measureText(`${hh}:${mm}`).width > 112) g.font = `bold ${--px}px "${f}"`;
  const wh = g.measureText(hh).width;
  const wc = g.measureText(':').width;
  const wm = g.measureText(mm).width;
  let x = 64 - (wh + wc + wm) / 2;
  g.textAlign = 'left';
  g.textBaseline = 'middle';
  g.fillStyle = CYAN;
  glow(g, CYAN, 10);
  g.fillText(hh, x, 50);
  g.fillText(mm, x + wh + wc, 50);
  g.fillStyle = PINK;
  glow(g, PINK, 10);
  g.fillText(':', x + wh, 48);
  glow(g, 'transparent', 0);

  // Date
  g.textBaseline = 'top';
  g.textAlign = 'center';
  g.fillStyle = PINK;
  g.font = `11px "${f}"`;
  g.fillText(`// ${d.toLocaleDateString(ctx.locale, { day: '2-digit', month: '2-digit', year: 'numeric' })}`, 64, 76);

  // Footer: segmented bar – seconds (3 s each) or otherwise the progress of the hour (5 min each)
  const seconds = Boolean(ctx.options.sekunden);
  const n = seconds ? 20 : 12;
  const lit = seconds ? Math.floor(d.getSeconds() / 3) + 1 : Math.floor(d.getMinutes() / 5) + 1;
  const color = seconds ? YELLOW : CYAN;
  const w = 114 / n;
  for (let i = 0; i < n; i++) {
    const on = i < lit;
    g.fillStyle = on ? color : '#16202a';
    if (on && i === lit - 1) glow(g, color, 6);
    g.fillRect(Math.round(7 + i * w), 100, Math.round(w) - 2, 14);
    glow(g, 'transparent', 0);
  }

  // Scanlines
  g.fillStyle = 'rgba(0,0,0,0.22)';
  for (let y = 0; y < 128; y += 3) g.fillRect(0, y, 128, 1);
}

export default {
  name: { en: 'Clock', de: 'Uhr' },
  interval: 1000,  // check every second whether the display is still correct; only sent when the image changed
  sendGap: 1000,
  options: { theme: 'Cyberpunk', farbe: '#30c0ff', sekunden: false },
  choices: { theme: ['Simple', 'Cyberpunk'] },
  labels: { theme: 'Theme', farbe: { en: 'Color', de: 'Farbe' }, sekunden: { en: 'Seconds', de: 'Sekunden' } },

  draw(g, ctx) {
    if (ctx.options.theme === 'Cyberpunk') cyberpunk(g, ctx);
    else simple(g, ctx);
  },
};
