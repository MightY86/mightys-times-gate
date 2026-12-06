// Git repo: name, last commit, commit time, outgoing and incoming commits – theme Cyberpunk or Simple.
const CYAN = '#00f0ff';
const PINK = '#ff2a6d';
const YELLOW = '#fcee0a';
const DIM = '#5a6b7a';
const GREEN = '#39ff14';

const TEXT = {
  en: {
    now: 'just now', ago: (n, unit) => `${n} ${unit} ago`,
    noRepo: 'NO REPO', pick: 'Choose a folder', noGit: 'NOT A GIT REPO', local: 'local', noCommit: '(no commit)',
  },
  de: {
    now: 'gerade eben', ago: (n, unit) => `vor ${n} ${unit}`,
    noRepo: 'KEIN REPO', pick: 'Ordner wählen', noGit: 'KEIN GIT-REPO', local: 'lokal', noCommit: '(kein Commit)',
  },
};

function ago(ms, t) {
  const s = Math.max(0, Math.floor(ms / 1000));
  if (s < 60) return t.now;
  if (s < 3600) return t.ago(Math.floor(s / 60), 'min');
  if (s < 86400) return t.ago(Math.floor(s / 3600), 'h');
  return t.ago(Math.floor(s / 86400), 'd');
}

/** Shrink or truncate text until it fits into maxWidth. */
function fit(g, text, maxWidth, size, min, style, font) {
  let px = size;
  g.font = `${style} ${px}px "${font}"`;
  while (px > min && g.measureText(text).width > maxWidth) g.font = `${style} ${--px}px "${font}"`;
  let t = text;
  while (t.length > 1 && g.measureText(t).width > maxWidth) t = t.slice(0, -2) + '…';
  return t;
}

function glow(g, color, blur) {
  g.shadowColor = color;
  g.shadowBlur = blur;
}

/** Repo data for the configured folder: { repo } or { error: 'noRepo' | 'noGit' }. Keeps the last result if git fails. */
async function load(ctx) {
  if (!ctx.options.ordner) return { error: 'noRepo' };
  try {
    ctx.state.last = await ctx.git(String(ctx.options.ordner), Number(ctx.options.fetchMinuten) || 0);
  } catch {
    if (!ctx.state.last) return { error: 'noGit' };
  }
  return { repo: ctx.state.last };
}

/** First lines of the commit subject; a third line is squeezed into the second one. */
function subject(g, ctx, r, t, width, size, f) {
  const all = ctx.wrap(r.subject || t.noCommit, width);
  const lines = all.slice(0, 2);
  if (all.length > 2) lines[1] = fit(g, lines[1] + ' ' + all[2], width, size, size, '', f);
  return lines;
}

function simple(g, ctx, data, t) {
  const f = ctx.font;
  g.textBaseline = 'top';
  g.textAlign = 'left';
  if (data.error) {
    g.fillStyle = data.error === 'noGit' ? '#ff5a5a' : '#fff';
    g.font = `bold 14px "${f}"`;
    g.fillText(t[data.error], 4, 48);
    if (data.error === 'noRepo') {
      g.fillStyle = '#8a8c95';
      g.font = `11px "${f}"`;
      g.fillText(t.pick, 4, 68);
    }
    return;
  }
  const r = data.repo;
  const clean = !r.ahead && !r.behind && !r.dirty;
  const color = clean ? '#3ad06b' : '#f0a030';

  // Header: branch, green when everything is in sync and clean
  g.fillStyle = color;
  g.fillRect(0, 0, 128, 20);
  g.fillStyle = '#000';
  g.textBaseline = 'middle';
  g.fillText(fit(g, r.branch || '?', 120, 13, 9, 'bold', f), 5, 11);
  g.textBaseline = 'top';

  // Repo name and owner
  g.fillStyle = '#fff';
  g.fillText(fit(g, r.name, 120, 15, 10, 'bold', f), 4, 24);
  g.fillStyle = '#8a8c95';
  g.fillText(fit(g, r.owner || t.local, 120, 11, 9, '', f), 4, 42);

  // Last commit
  g.fillStyle = '#fff';
  g.font = `11px "${f}"`;
  subject(g, ctx, r, t, 120, 11, f).forEach((line, i) => g.fillText(line, 4, 58 + i * 13));
  g.fillStyle = color;
  g.font = `bold 10px "${f}"`;
  g.fillText(r.hash, 4, 86);
  const hw = g.measureText(r.hash).width;
  g.fillStyle = '#8a8c95';
  g.fillText(fit(g, r.time ? ago(ctx.now.getTime() - r.time, t) : '', 116 - hw, 10, 8, '', f), 9 + hw, 86);

  // Footer: outgoing / incoming / modified, grey while zero
  g.fillStyle = '#2a2c33';
  g.fillRect(0, 103, 128, 1);
  g.font = `bold 14px "${f}"`;
  g.textAlign = 'center';
  [['↑', r.ahead, '#ff6b8b'], ['↓', r.behind, '#30c0ff'], ['±', r.dirty, '#ffd24a']].forEach(([sign, value, c], i) => {
    g.fillStyle = value > 0 ? c : '#5a5c65';
    g.fillText(`${sign}${value == null ? '–' : value}`, 22 + i * 42, 109);
  });
  g.textAlign = 'left';
}

function cyberpunk(g, ctx, data, t) {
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

  if (data.error === 'noRepo') {
    g.fillStyle = YELLOW;
    g.font = `bold 13px "${f}"`;
    g.fillText(t.noRepo, 10, 50);
    g.fillStyle = DIM;
    g.font = `10px "${f}"`;
    g.fillText(t.pick, 10, 68);
    return;
  }

  if (data.error === 'noGit') {
    g.fillStyle = PINK;
    g.font = `bold 13px "${f}"`;
    g.fillText(t.noGit, 10, 50);
    return;
  }
  const r = data.repo;

  // Header: yellow label with the branch
  g.fillStyle = YELLOW;
  g.beginPath();
  g.moveTo(6, 6); g.lineTo(82, 6); g.lineTo(90, 14); g.lineTo(90, 19); g.lineTo(6, 19); g.closePath();
  g.fill();
  g.fillStyle = '#000';
  g.fillText(fit(g, `> ${r.branch || '?'}`.toUpperCase(), 76, 10, 8, 'bold', f), 9, 7);
  // State lamp: green = everything in sync and clean
  const clean = !r.ahead && !r.behind && !r.dirty;
  g.fillStyle = clean ? GREEN : PINK;
  glow(g, g.fillStyle, 6);
  g.fillRect(112, 8, 8, 8);
  glow(g, 'transparent', 0);

  // Repo name
  g.fillStyle = CYAN;
  glow(g, CYAN, 8);
  g.fillText(fit(g, r.name, 114, 19, 11, 'bold', f), 7, 23);
  glow(g, 'transparent', 0);
  g.fillStyle = PINK;
  g.font = `9px "${f}"`;
  g.fillText(fit(g, `// ${r.owner || t.local}`, 114, 9, 8, '', f), 7, 44);

  // Last commit
  g.fillStyle = PINK;
  g.fillRect(7, 57, 2, 34);
  g.fillStyle = '#e8f6ff';
  g.font = `10px "${f}"`;
  subject(g, ctx, r, t, 108, 10, f).forEach((line, i) => g.fillText(line, 13, 56 + i * 12));
  g.fillStyle = YELLOW;
  g.font = `bold 9px "${f}"`;
  g.fillText(r.hash, 13, 81);
  const hw = g.measureText(r.hash).width;
  g.fillStyle = DIM;
  g.font = `9px "${f}"`;
  g.fillText(fit(g, r.time ? ago(ctx.now.getTime() - r.time, t) : '', 100 - hw, 9, 8, '', f), 18 + hw, 81);

  // Footer: outgoing / incoming / modified
  const cell = (x, w, sign, value, color) => {
    const on = value > 0;
    g.strokeStyle = on ? color : '#24303c';
    g.fillStyle = on ? color + '26' : 'transparent';
    if (on) glow(g, color, 5);
    g.fillRect(x, 98, w, 20);
    g.strokeRect(x + 0.5, 98.5, w - 1, 19);
    glow(g, 'transparent', 0);
    g.fillStyle = on ? color : DIM;
    g.font = `bold 12px "${f}"`;
    g.textAlign = 'center';
    g.fillText(`${sign}${value == null ? '–' : value}`, x + w / 2, 102);
    g.textAlign = 'left';
  };
  cell(7, 36, '↑', r.ahead, PINK);
  cell(46, 36, '↓', r.behind, CYAN);
  cell(85, 32, '±', r.dirty, YELLOW);

  // Scanlines
  g.fillStyle = 'rgba(0,0,0,0.22)';
  for (let y = 0; y < 128; y += 3) g.fillRect(0, y, 128, 1);
}

export default {
  name: 'Git Repo',
  // While the last commit is less than an hour old, "n min ago" changes every minute;
  // after that, the interval at which the remote is fetched is enough.
  interval(ctx) {
    const r = ctx.state.last;
    const young = !r || ctx.now.getTime() - r.time < 3600000;
    return young ? 60000 : Math.max(1, Number(ctx.options.fetchMinuten) || 5) * 60000;
  },
  sendGap: 5000,
  options: { ordner: '', fetchMinuten: 5, theme: 'Cyberpunk' },
  choices: { theme: ['Simple', 'Cyberpunk'] },
  pick: { ordner: 'folder' },
  labels: { fetchMinuten: { en: 'Fetch every (min)', de: 'Abholen alle (min)' }, theme: 'Theme' },

  async draw(g, ctx) {
    const t = TEXT[ctx.lang] ?? TEXT.en;
    const data = await load(ctx);
    if (ctx.options.theme === 'Simple') simple(g, ctx, data, t);
    else cyberpunk(g, ctx, data, t);
  },
};
