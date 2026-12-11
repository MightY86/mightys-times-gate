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

const DATE_FORMATS = ['Auto', 'DD.MM.YYYY', 'MM/DD/YYYY', 'DD/MM/YYYY', 'YYYY-MM-DD', 'D MMM YYYY', 'MMM D, YYYY'];

/** Date in the chosen format; "Auto" follows the app language. Month names come from the app language. */
function formatDate(d, ctx) {
  let fmt = String(ctx.options.dateFormat || 'Auto');
  if (!DATE_FORMATS.includes(fmt) || fmt === 'Auto') fmt = ctx.lang === 'de' ? 'DD.MM.YYYY' : 'MM/DD/YYYY';
  const month = d.toLocaleDateString(ctx.locale, { month: 'short' });
  return fmt.replace(/YYYY|MMM|MM|DD|D/g, (token) => ({
    YYYY: String(d.getFullYear()), MMM: month, MM: pad(d.getMonth() + 1), DD: pad(d.getDate()), D: String(d.getDate()),
  })[token]);
}

/** Hours and minutes; in 12-hour mode without a leading zero and with AM/PM. */
function clockTime(d, ctx) {
  const mm = pad(d.getMinutes());
  if (ctx.options.time !== '12h') return { hh: pad(d.getHours()), mm, ampm: '' };
  return { hh: String(d.getHours() % 12 || 12), mm, ampm: d.getHours() < 12 ? 'AM' : 'PM' };
}

/** Use the largest font size (up to max) at which the text fits into width. */
function fitFont(g, text, max, min, width, style, font) {
  let px = max;
  g.font = `${style} ${px}px "${font}"`;
  while (px > min && g.measureText(text).width > width) g.font = `${style} ${--px}px "${font}"`;
  return px;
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

  const { hh, mm, ampm } = clockTime(d, ctx);
  const time = `${hh}:${mm}`;
  g.fillStyle = ctx.options.color;
  if (ampm) {
    // AM/PM small next to the time; both together centred
    g.font = `bold 13px "${ctx.font}"`;
    const wa = g.measureText(ampm).width + 3;
    fitFont(g, time, 44, 20, 124 - wa, 'bold', ctx.font);
    const wt = g.measureText(time).width;
    const x = 64 - (wt + wa) / 2;
    g.textAlign = 'left';
    g.fillText(time, x, 52);
    g.font = `bold 13px "${ctx.font}"`;
    g.textBaseline = 'alphabetic';
    g.fillText(ampm, x + wt + 3, 66);
    g.textBaseline = 'middle';
    g.textAlign = 'center';
  } else {
    fitFont(g, time, 44, 20, 124, 'bold', ctx.font);
    g.fillText(time, 64, 52);
  }

  g.fillStyle = '#9a9ca5';
  const date = `${d.toLocaleDateString(ctx.locale, { weekday: 'short' })}, ${formatDate(d, ctx)}`;
  fitFont(g, date, 15, 9, 122, '', ctx.font);
  g.fillText(date, 64, 92);
}

/** Cyberpunk: everything that doesn't change – gradient, grid, frame and the yellow header label. */
function cyberBackground(g) {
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
}

/** Cyberpunk footer: segmented bar with the progress of the hour (5 min each). */
function cyberBar(g, minutes) {
  const n = 12;
  const lit = Math.floor(minutes / 5) + 1;
  const w = 114 / n;
  for (let i = 0; i < n; i++) {
    const on = i < lit;
    g.fillStyle = on ? CYAN : '#16202a';
    if (on && i === lit - 1) glow(g, CYAN, 6);
    g.fillRect(Math.round(7 + i * w), 100, Math.round(w) - 2, 14);
    glow(g, 'transparent', 0);
  }
}

function scanlines(g) {
  g.fillStyle = 'rgba(0,0,0,0.22)';
  for (let y = 0; y < 128; y += 3) g.fillRect(0, y, 128, 1);
}

function cyberpunk(g, ctx) {
  const d = ctx.now;
  const f = ctx.font;
  g.textBaseline = 'top';
  g.textAlign = 'left';
  cyberBackground(g);
  g.fillStyle = '#000';
  g.font = `bold 10px "${f}"`;
  g.fillText(`> ${d.toLocaleDateString(ctx.locale, { weekday: 'long' })}`.toUpperCase(), 9, 7);
  g.fillStyle = DIM;
  g.font = `bold 9px "${f}"`;
  g.textAlign = 'right';
  g.fillText(`${ctx.t({ en: 'WK', de: 'KW' })} ${week(d)}`, 121, 8);

  // Time: digits in cyan, colon in pink
  const { hh, mm, ampm } = clockTime(d, ctx);
  g.font = `bold 11px "${f}"`;
  const wa = ampm ? g.measureText(ampm).width + 3 : 0;
  fitFont(g, `${hh}:${mm}`, 42, 20, 112 - wa, 'bold', f);
  const wh = g.measureText(hh).width;
  const wc = g.measureText(':').width;
  const wm = g.measureText(mm).width;
  const x = 64 - (wh + wc + wm + wa) / 2;
  g.textAlign = 'left';
  g.textBaseline = 'middle';
  g.fillStyle = CYAN;
  glow(g, CYAN, 10);
  g.fillText(hh, x, 50);
  g.fillText(mm, x + wh + wc, 50);
  g.fillStyle = PINK;
  glow(g, PINK, 10);
  g.fillText(':', x + wh, 48);
  if (ampm) {
    g.font = `bold 11px "${f}"`;
    g.textBaseline = 'alphabetic';
    g.fillText(ampm, x + wh + wc + wm + 3, 63);
  }
  glow(g, 'transparent', 0);

  // Date
  g.textBaseline = 'top';
  g.textAlign = 'center';
  g.fillStyle = PINK;
  const date = `// ${formatDate(d, ctx)}`;
  fitFont(g, date, 11, 8, 112, '', f);
  g.fillText(date, 64, 76);

  cyberBar(g, d.getMinutes());
  scanlines(g);
}

// ---- Live on the ESP32 station: the same picture as building blocks (see "ESP32 station" in the README) ----

/** Date format with the station's placeholders, e.g. "{DD}.{MM}.{YYYY}"; month names come from the list "month". */
function dateTemplate(ctx) {
  let fmt = String(ctx.options.dateFormat || 'Auto');
  if (!DATE_FORMATS.includes(fmt) || fmt === 'Auto') fmt = ctx.lang === 'de' ? 'DD.MM.YYYY' : 'MM/DD/YYYY';
  return fmt.replace(/YYYY|MMM|MM|DD|D/g, (token) => (token === 'MMM' ? '{month}' : `{${token}}`));
}

/** Weekday and month names in the app's language (Sunday first, as the station counts). */
function names(ctx, options, count, date) {
  return Array.from({ length: count }, (_, i) => date(i).toLocaleDateString(ctx.locale, options));
}
const weekdays = (ctx, style) => names(ctx, { weekday: style }, 7, (i) => new Date(2024, 0, 7 + i));
const months = (ctx) => names(ctx, { month: 'short' }, 12, (i) => new Date(2024, i, 28));

/** The widest date of the year (day 28 of every month), for the font size. */
function widestDate(g, ctx, prefix) {
  let widest = '';
  for (let m = 0; m < 12; m++) {
    const text = prefix(new Date(2024, m, 28)) + formatDate(new Date(2024, m, 28), ctx);
    if (g.measureText(text).width > g.measureText(widest).width) widest = text;
  }
  return widest;
}

/** Widest possible time, for the font size (digits are usually all the same width). */
function widestTime(g, ctx) {
  const digit = [...'0123456789'].reduce((a, b) => (g.measureText(b).width > g.measureText(a).width ? b : a));
  return ctx.options.time === '12h' ? `12:${digit}${digit}` : `${digit}${digit}:${digit}${digit}`;
}

function simpleStation(g, ctx) {
  const f = ctx.font;
  const twelve = ctx.options.time === '12h';
  g.font = `bold 13px "${f}"`;
  const wa = twelve ? Math.max(g.measureText('AM').width, g.measureText('PM').width) + 3 : 0;
  g.font = `bold 44px "${f}"`;
  const big = `bold ${fitFont(g, widestTime(g, ctx), 44, 20, 124 - wa, 'bold', f)}px "${f}"`;
  const color = String(ctx.options.color);
  const time = [{ text: `{${twelve ? 'hh' : 'HH'}}:{mm}`, font: big, color, baseline: 'middle', y: 52 }];
  if (twelve) time.push({ text: '{ampm}', font: `bold 13px "${f}"`, color, y: 66, dx: 3 });
  const short = weekdays(ctx, 'short');
  g.font = `15px "${f}"`;
  const dateFont = `${fitFont(g, widestDate(g, ctx, (d) => `${short[d.getDay()]}, `), 15, 9, 122, '', f)}px "${f}"`;
  return {
    lists: { ampm: { by: 'ampm', values: ['AM', 'PM'] }, weekday: { by: 'weekday', values: short }, month: { by: 'month', values: months(ctx) } },
    items: [
      { x: 64, align: 'center', runs: time },
      { x: 64, align: 'center', runs: [{ text: `{weekday}, ${dateTemplate(ctx)}`, font: dateFont, color: '#9a9ca5', baseline: 'middle', y: 92 }] },
    ],
  };
}

function cyberpunkStation(g, ctx) {
  const f = ctx.font;
  const twelve = ctx.options.time === '12h';
  g.font = `bold 11px "${f}"`;
  const wa = twelve ? Math.max(g.measureText('AM').width, g.measureText('PM').width) + 3 : 0;
  g.font = `bold 42px "${f}"`;
  const big = `bold ${fitFont(g, widestTime(g, ctx), 42, 20, 112 - wa, 'bold', f)}px "${f}"`;
  const cyan = { font: big, color: CYAN, glow: [CYAN, 10], baseline: 'middle', y: 50 };
  const time = [
    { ...cyan, text: `{${twelve ? 'hh' : 'HH'}}` },
    { ...cyan, text: ':', color: PINK, glow: [PINK, 10], y: 48 },
    { ...cyan, text: '{mm}' },
  ];
  if (twelve) time.push({ text: '{ampm}', font: `bold 11px "${f}"`, color: PINK, glow: [PINK, 10], y: 63, dx: 3 });
  g.font = `11px "${f}"`;
  const dateFont = `${fitFont(g, widestDate(g, ctx, () => '// '), 11, 8, 112, '', f)}px "${f}"`;
  return {
    background: cyberBackground,
    overlay: scanlines,
    lists: {
      header: { by: 'weekday', values: weekdays(ctx, 'long').map((w) => `> ${w}`.toUpperCase()) },
      ampm: { by: 'ampm', values: ['AM', 'PM'] },
      month: { by: 'month', values: months(ctx) },
    },
    items: [
      { x: 9, runs: [{ text: '{header}', font: `bold 10px "${f}"`, color: '#000', baseline: 'top', y: 7 }] },
      { x: 121, align: 'right', runs: [{ text: `${ctx.t({ en: 'WK', de: 'KW' })} {WW}`, font: `bold 9px "${f}"`, color: DIM, baseline: 'top', y: 8 }] },
      { x: 64, align: 'center', runs: time },
      { x: 64, align: 'center', runs: [{ text: `// ${dateTemplate(ctx)}`, font: dateFont, color: PINK, baseline: 'top', y: 76 }] },
    ],
    sprites: [{ x: 0, y: 92, w: 128, h: 30, by: 'm5', count: 12, draw: (g, i) => cyberBar(g, i * 5) }],
  };
}

export default {
  name: { en: 'Clock', de: 'Uhr' },
  interval: 1000,  // notices the minute change within a second; only sent when the image changed (once a minute)
  sendGap: 1000,
  options: { theme: 'Cyberpunk', time: '24h', dateFormat: 'Auto', color: '#30c0ff' },
  choices: { theme: ['Simple', 'Cyberpunk'], time: ['24h', '12h'], dateFormat: DATE_FORMATS },
  labels: {
    theme: 'Theme', time: { en: 'Time', de: 'Uhrzeit' }, dateFormat: { en: 'Date format', de: 'Datumsformat' },
    color: { en: 'Color', de: 'Farbe' },
  },

  draw(g, ctx) {
    if (ctx.options.theme === 'Cyberpunk') cyberpunk(g, ctx);
    else simple(g, ctx);
  },

  /** Building blocks for the ESP32 station, which then keeps the clock running while the PC is off. */
  station(g, ctx) {
    return ctx.options.theme === 'Cyberpunk' ? cyberpunkStation(g, ctx) : simpleStation(g, ctx);
  },
};
