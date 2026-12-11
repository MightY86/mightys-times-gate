// Website status: is a web address reachable? HTTP status, response time and the time of the last check.
// Also runs live on the ESP32 station, which then checks the address itself.
const CYAN = '#00f0ff';
const PINK = '#ff2a6d';
const YELLOW = '#fcee0a';
const DIM = '#5a6b7a';
const GREEN = '#39ff14';
const OK = '#3ad06b';
const BAD = '#ff5a5a';

const TEXT = {
  en: { online: 'ONLINE', offline: 'OFFLINE', checked: 'checked', empty: ['Enter an address', 'under "url"'], checking: 'checking …' },
  de: { online: 'ONLINE', offline: 'OFFLINE', checked: 'geprüft', empty: ['Adresse unter', '„url“ eintragen'], checking: 'prüfe …' },
};

const pad = (n) => String(n).padStart(2, '0');

function glow(g, color, blur) {
  g.shadowColor = color;
  g.shadowBlur = blur;
}

function host(url) {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}

/** Address with https:// if no scheme was given. */
function address(ctx) {
  const u = String(ctx.options.url ?? '').trim();
  return !u || /^https?:\/\//i.test(u) ? u : `https://${u}`;
}

/** Cut text with "…" until it fits. */
function cut(g, text, width) {
  let t = text;
  while (t.length > 1 && g.measureText(t).width > width) t = t.slice(0, -2) + '…';
  return t;
}

function label(ctx) {
  return String(ctx.options.title || '') || host(address(ctx)) || 'WEBSITE';
}

// ---- Cyberpunk ----

function cyberBackground(g, ctx) {
  const bg = g.createLinearGradient(0, 0, 128, 128);
  bg.addColorStop(0, '#0a0514');
  bg.addColorStop(1, '#03101a');
  g.fillStyle = bg;
  g.fillRect(0, 0, 128, 128);
  g.fillStyle = 'rgba(0,240,255,0.06)';
  for (let x = 0; x < 128; x += 16) g.fillRect(x, 0, 1, 128);
  for (let y = 0; y < 128; y += 16) g.fillRect(0, y, 128, 1);
  g.strokeStyle = CYAN;
  g.lineWidth = 1;
  glow(g, CYAN, 6);
  g.beginPath();
  g.moveTo(10.5, 1.5); g.lineTo(126.5, 1.5); g.lineTo(126.5, 117.5); g.lineTo(117.5, 126.5);
  g.lineTo(1.5, 126.5); g.lineTo(1.5, 10.5); g.closePath();
  g.stroke();
  glow(g, 'transparent', 0);
  // Header: yellow label with the name of the site
  g.fillStyle = YELLOW;
  g.beginPath();
  g.moveTo(6, 6); g.lineTo(90, 6); g.lineTo(98, 14); g.lineTo(98, 19); g.lineTo(6, 19); g.closePath();
  g.fill();
  g.fillStyle = '#000';
  g.textBaseline = 'top';
  g.textAlign = 'left';
  g.font = `bold 10px "${ctx.font}"`;
  g.fillText(cut(g, `> ${label(ctx)}`.toUpperCase(), 84), 9, 7);
  // Host below the state
  g.fillStyle = PINK;
  g.font = `9px "${ctx.font}"`;
  g.textAlign = 'center';
  g.fillText(cut(g, `// ${host(address(ctx))}`, 112), 64, 86);
}

function cyberLamp(g, up) {
  g.fillStyle = up ? GREEN : PINK;
  glow(g, g.fillStyle, 6);
  g.fillRect(112, 8, 8, 8);
  glow(g, 'transparent', 0);
}

function scanlines(g) {
  g.fillStyle = 'rgba(0,0,0,0.22)';
  for (let y = 0; y < 128; y += 3) g.fillRect(0, y, 128, 1);
}

// ---- Simple ----

function simpleBackground(g, ctx) {
  g.fillStyle = '#000';
  g.fillRect(0, 0, 128, 128);
  g.fillStyle = '#8a8c95';
  g.textBaseline = 'top';
  g.textAlign = 'center';
  g.font = `11px "${ctx.font}"`;
  g.fillText(cut(g, host(address(ctx)), 120), 64, 84);
  g.fillStyle = '#2a2c33';
  g.fillRect(0, 103, 128, 1);
}

function simpleHeader(g, ctx, up) {
  g.fillStyle = up ? OK : BAD;
  g.fillRect(0, 0, 128, 20);
  g.fillStyle = '#000';
  g.textBaseline = 'middle';
  g.textAlign = 'left';
  g.font = `bold 12px "${ctx.font}"`;
  g.fillText(cut(g, label(ctx), 118), 5, 11);
}

/** Layout shared by the app and the station: font, color and position of each text. */
function layout(ctx, neon) {
  const f = ctx.font;
  return neon
    ? {
      state: { font: `bold 22px "${f}"`, y: 50, baseline: 'middle', up: { color: GREEN, glow: [GREEN, 10] }, down: { color: PINK, glow: [PINK, 10] } },
      line: { font: `bold 11px "${f}"`, y: 66, baseline: 'top', color: CYAN },
      checked: { font: `9px "${f}"`, y: 104, baseline: 'top', color: DIM },
    }
    : {
      state: { font: `bold 22px "${f}"`, y: 46, baseline: 'middle', up: { color: OK }, down: { color: BAD } },
      line: { font: `11px "${f}"`, y: 64, baseline: 'top', color: '#fff' },
      checked: { font: `10px "${f}"`, y: 109, baseline: 'top', color: '#8a8c95' },
    };
}

function message(g, ctx, lines, neon) {
  if (neon) cyberBackground(g, ctx);
  else simpleBackground(g, ctx);
  g.fillStyle = neon ? DIM : '#fff';
  g.textAlign = 'center';
  g.textBaseline = 'top';
  g.font = `bold 11px "${ctx.font}"`;
  lines.forEach((l, i) => g.fillText(l, 64, 44 + i * 14));
  if (neon) scanlines(g);
}

export default {
  name: { en: 'Website Status', de: 'Website-Status' },
  interval: 5000,
  sendGap: 2000,
  options: { url: '', title: '', checkMinutes: 1, theme: 'Cyberpunk' },
  choices: { theme: ['Simple', 'Cyberpunk'] },
  labels: { url: 'URL', title: { en: 'Title', de: 'Titel' }, checkMinutes: { en: 'Check every (min)', de: 'Prüfen alle (min)' }, theme: 'Theme' },

  async draw(g, ctx) {
    const t = TEXT[ctx.lang] ?? TEXT.en;
    const neon = ctx.options.theme !== 'Simple';
    const url = address(ctx);
    const s = ctx.state;
    if (!url) return message(g, ctx, t.empty, neon);
    if (s.url !== url) Object.assign(s, { url, result: null, at: 0 });
    const every = Math.max(1, Number(ctx.options.checkMinutes) || 1) * 60000;
    if (Date.now() - s.at >= every) {
      s.at = Date.now();
      s.result = await ctx.httpStatus(url);
      s.checkedAt = new Date();
    }
    if (!s.result) return message(g, ctx, [t.checking], neon);
    const r = s.result;
    const L = layout(ctx, neon);
    if (neon) {
      cyberBackground(g, ctx);
      cyberLamp(g, r.ok);
    } else {
      simpleBackground(g, ctx);
      simpleHeader(g, ctx, r.ok);
    }
    g.textAlign = 'center';
    const text = (spec, value, style = spec) => {
      g.font = spec.font;
      g.textBaseline = spec.baseline;
      g.fillStyle = style.color;
      if (style.glow) glow(g, style.glow[0], style.glow[1]);
      g.fillText(value, 64, spec.y);
      glow(g, 'transparent', 0);
    };
    text(L.state, r.ok ? t.online : t.offline, r.ok ? L.state.up : L.state.down);
    text(L.line, `HTTP ${r.status || '-'} · ${r.status ? r.ms : '-'} ms`);
    text(L.checked, `${t.checked} ${pad(s.checkedAt.getHours())}:${pad(s.checkedAt.getMinutes())}`);
    if (neon) scanlines(g);
  },

  /** Live on the station: it checks the address itself. */
  station(g, ctx) {
    const url = address(ctx);
    const r = ctx.state.result;
    if (!url || !r) return null;
    const t = TEXT[ctx.lang] ?? TEXT.en;
    const neon = ctx.options.theme !== 'Simple';
    const L = layout(ctx, neon);
    const keys = ['up', 'down'];
    const center = (spec, text, extra = {}) => ({ x: 64, align: 'center', runs: [{ text, font: spec.font, baseline: spec.baseline, y: spec.y, color: spec.color, ...extra }] });
    return {
      background: (g) => (neon ? cyberBackground(g, ctx) : simpleBackground(g, ctx)),
      overlay: neon ? scanlines : undefined,
      sprites: [neon
        ? { x: 100, y: 0, w: 28, h: 26, by: '@site.ok', keys, draw: (g, i) => cyberLamp(g, i === 0) }
        : { x: 0, y: 0, w: 128, h: 20, by: '@site.ok', keys, draw: (g, i) => simpleHeader(g, ctx, i === 0) }],
      lists: { state: { by: '@site.ok', keys, values: [t.online, t.offline] } },
      items: [
        center(L.state, '{state}', { color: L.state.up.color, choose: { by: '@site.ok', keys, styles: [L.state.up, L.state.down] } }),
        center(L.line, 'HTTP {site.code} · {site.ms} ms'),
        center(L.checked, `${t.checked} {site.at}`),
      ],
      sources: [{
        name: 'site', type: 'status', url, every: Math.max(60, (Number(ctx.options.checkMinutes) || 1) * 60),
        initial: { ok: r.ok ? 'up' : 'down', code: r.status || '-', ms: r.status ? r.ms : '-', at: Math.floor(ctx.state.checkedAt / 1000) },
      }],
    };
  },
};
