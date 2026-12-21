// Shows what Claude is doing right now (delivered via the Claude Code hooks, see README).
const COLORS = { idle: '#666a75', working: '#f0a030', waiting: '#ff5a5a', done: '#4cc66a' };
const TEXT = {
  en: { idle: 'READY', working: 'WORKING', waiting: 'WAITING', done: 'DONE', none: 'No events yet' },
  de: { idle: 'BEREIT', working: 'ARBEITET', waiting: 'WARTET', done: 'FERTIG', none: 'Noch keine Ereignisse' },
};
const text = (ctx) => TEXT[ctx.lang] ?? TEXT.en;

const CYAN = '#00f0ff';
const PINK = '#ff2a6d';
const YELLOW = '#fcee0a';
const GREEN = '#39ff14';
const DIM = '#5a6b7a';
const NEON = { idle: DIM, working: YELLOW, waiting: PINK, done: GREEN };

function glow(g, color, blur) {
  g.shadowColor = color;
  g.shadowBlur = blur;
}

function cyberpunk(g, ctx) {
  const c = ctx.options.agent === 'Codex' ? ctx.codex : ctx.claude;
  const f = ctx.font;
  const color = NEON[c.state] ?? DIM;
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

  // Header: label in the state color, state lamp on the right
  g.fillStyle = color;
  g.beginPath();
  g.moveTo(6, 6); g.lineTo(82, 6); g.lineTo(90, 14); g.lineTo(90, 19); g.lineTo(6, 19); g.closePath();
  g.fill();
  g.fillStyle = '#000';
  g.font = `bold 10px "${f}"`;
  g.fillText(`> ${text(ctx)[c.state] ?? c.state}`, 9, 7);
  g.fillStyle = color;
  glow(g, color, 6);
  g.fillRect(112, 8, 8, 8);
  glow(g, 'transparent', 0);

  // Project
  let y = 23;
  if (c.project) {
    g.fillStyle = CYAN;
    g.font = `10px "${f}"`;
    g.fillText(ctx.wrap(`// ${c.project}`, 112)[0], 8, y);
    y += 14;
  }

  // Current step of the task list, with a pink bar in front
  const size = Number(ctx.options.textSize) || 13;
  if (c.step) {
    g.font = `bold ${size}px "${f}"`;
    const wrapped = ctx.wrap(c.step, 106).slice(0, 2);
    g.fillStyle = PINK;
    g.fillRect(8, y + 1, 2, wrapped.length * (size + 2) - 2);
    g.fillStyle = YELLOW;
    for (const line of wrapped) {
      g.fillText(line, 14, y);
      y += size + 2;
    }
    y += 3;
  }

  // What is happening right now
  g.fillStyle = '#e8f6ff';
  g.font = `${size}px "${f}"`;
  const activity = c.activity || (c.updatedAt ? '' : text(ctx).none);
  for (const line of ctx.wrap(activity, 112)) {
    if (y + size > 120) break;
    g.fillText(line, 8, y);
    y += size + 2;
  }

  // Scanlines
  g.fillStyle = 'rgba(0,0,0,0.22)';
  for (let yy = 0; yy < 128; yy += 3) g.fillRect(0, yy, 128, 1);
}

export default {
  name: 'Claude / Codex Status',
  interval: 250,   // notice status changes quickly …
  sendGap: 1000,   // … but send at most one image per second
  options: { agent: 'Claude', theme: 'Cyberpunk', textSize: 13 },
  labels: { agent: { en: 'Source', de: 'Quelle' }, theme: 'Theme', textSize: { en: 'Text size', de: 'Schriftgröße' } },
  choices: { agent: ['Claude', 'Codex'], theme: ['Simple', 'Cyberpunk'] },

  draw(g, ctx) {
    if (ctx.options.theme === 'Cyberpunk') return cyberpunk(g, ctx);
    const c = ctx.options.agent === 'Codex' ? ctx.codex : ctx.claude;
    const color = COLORS[c.state] ?? COLORS.idle;

    // Header: state
    g.fillStyle = color;
    g.fillRect(0, 0, 128, 20);
    g.fillStyle = '#000';
    g.font = `bold 13px "${ctx.font}"`;
    g.textBaseline = 'middle';
    g.fillText(text(ctx)[c.state] ?? c.state, 5, 11);

    // Project
    g.textBaseline = 'top';
    g.fillStyle = '#8a8c95';
    g.font = `11px "${ctx.font}"`;
    let y = 24;
    if (c.project) {
      g.fillText(ctx.wrap(c.project, 120)[0], 4, y);
      y += 15;
    }

    // Current step of the task list
    const size = Number(ctx.options.textSize) || 13;
    if (c.step) {
      g.fillStyle = color;
      g.font = `bold ${size}px "${ctx.font}"`;
      for (const line of ctx.wrap(c.step, 120).slice(0, 2)) {
        g.fillText(line, 4, y);
        y += size + 2;
      }
      y += 3;
    }

    // What is happening right now
    g.fillStyle = '#fff';
    g.font = `${size}px "${ctx.font}"`;
    const activity = c.activity || (c.updatedAt ? '' : text(ctx).none);
    for (const line of ctx.wrap(activity, 120)) {
      if (y + size > 128) break;
      g.fillText(line, 4, y);
      y += size + 2;
    }
  },
};
