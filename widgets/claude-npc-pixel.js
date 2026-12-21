// A small NPC that shows what Claude is doing right now – one endless loop per state:
//   sleeping – nothing has happened for a while   cheering – just finished
//   reading  – researching (reading, searching)   coding   – writing code / running commands
//   thinking – working, but without a tool        waiting  – needs your input
//   standing – ready
// Drawn on a 32x32 grid (one grid point = 4 pixels).

const S = 4;
const TAU = Math.PI * 2;
const CODE = /^(Edit|Write|NotebookEdit|Bash|PowerShell)$/;
const RESEARCH = /^(Read|Grep|Glob|WebSearch|WebFetch|Agent|Task|ToolSearch|Skill)$|browser|read|search|find|navigate|get_page|screenshot|list/i;

const r = (g, x, y, w, h, color) => {
  g.fillStyle = color;
  g.fillRect(Math.round(x) * S, Math.round(y) * S, Math.round(w) * S, Math.round(h) * S);
};

/** Darken (f < 1) or lighten (f > 1) a color. */
function shade(hex, f) {
  const n = parseInt(String(hex).slice(1), 16);
  const c = (v) => Math.max(0, Math.min(255, Math.round(v * f)));
  return `rgb(${c(n >> 16)}, ${c((n >> 8) & 255)}, ${c(n & 255)})`;
}

/**
 * The character. (x, y) is the top-left corner of the head.
 * eyes: 'open' | 'closed' | 'happy'; look: gaze direction {x, y}; arms: 'down' | 'up' | 'front' | 'wave'
 */
function npc(g, x, y, color, o = {}) {
  const dark = shade(color, 0.7);
  const light = shade(color, 1.25);
  const look = o.look ?? { x: 0, y: 0 };
  // Legs
  if (o.legs !== false) {
    r(g, x + 2, y + 14, 2, 3, dark);
    r(g, x + 6, y + 14, 2, 3, dark);
  }
  // Body
  r(g, x + 1, y + 8, 8, 6, dark);
  r(g, x + 3, y + 10, 4, 2, light);
  // Arms
  const armL = o.armL ?? 0;
  const armR = o.armR ?? 0;
  if (o.arms === 'up') {
    r(g, x - 2, y - 2, 2, 8, color);
    r(g, x + 10, y - 2, 2, 8, color);
  } else if (o.arms === 'front') {
    r(g, x - 1, y + 9, 2, 3 + armL, color);
    r(g, x + 9, y + 9, 2, 3 + armR, color);
  } else if (o.arms === 'wave') {
    r(g, x - 1, y + 8, 2, 5, color);
    r(g, x + 10 + armR, y - 2, 2, 8, color);
  } else {
    r(g, x - 1, y + 8, 2, 5, color);
    r(g, x + 9, y + 8, 2, 5, color);
  }
  // Head with antenna
  r(g, x + 4, y - 2, 2, 2, dark);
  r(g, x + 4, y - 3, 2, 1, o.antenna ?? '#ffe08a');
  r(g, x, y, 10, 8, color);
  r(g, x, y, 10, 1, light);
  // Eyes
  const ex = look.x;
  const ey = look.y;
  if (o.eyes === 'closed') {
    r(g, x + 2, y + 4, 2, 1, '#2a1a10');
    r(g, x + 6, y + 4, 2, 1, '#2a1a10');
  } else if (o.eyes === 'happy') {
    r(g, x + 2, y + 3, 2, 1, '#2a1a10');
    r(g, x + 1, y + 4, 1, 1, '#2a1a10');
    r(g, x + 4, y + 4, 1, 1, '#2a1a10');
    r(g, x + 6, y + 3, 2, 1, '#2a1a10');
    r(g, x + 5, y + 4, 1, 1, '#2a1a10');
    r(g, x + 8, y + 4, 1, 1, '#2a1a10');
    r(g, x + 4, y + 6, 2, 1, '#2a1a10'); // smile
  } else {
    r(g, x + 2 + ex, y + 3 + ey, 2, 2, '#2a1a10');
    r(g, x + 6 + ex, y + 3 + ey, 2, 2, '#2a1a10');
  }
}

function floor(g, color) {
  r(g, 0, 27, 32, 5, color);
  r(g, 0, 27, 32, 1, shade('#ffffff', 0.25));
}

const SCENES = {
  standing(g, color, p, k, n) {
    r(g, 0, 0, 32, 32, '#14303a');
    floor(g, '#1f4a52');
    const bob = Math.sin(p * TAU) > 0.5 ? 1 : 0;
    npc(g, 11, 10 + bob, color, { eyes: k >= n - 2 ? 'closed' : 'open' });
  },

  thinking(g, color, p) {
    r(g, 0, 0, 32, 32, '#1b2440');
    floor(g, '#2a3566');
    npc(g, 8, 10, color, { look: { x: 1, y: -1 } });
    // Thought bubble with moving dots
    r(g, 19, 9, 1, 1, '#ffffff');
    r(g, 20, 7, 2, 2, '#ffffff');
    r(g, 21, 1, 10, 6, '#ffffff');
    r(g, 22, 0, 8, 8, '#ffffff');
    const dots = Math.floor(p * 4);
    for (let i = 0; i < 3; i++) r(g, 23 + i * 2, 3, 1, 2, i < dots ? '#1b2440' : '#c8cde0');
  },

  waiting(g, color, p) {
    r(g, 0, 0, 32, 32, '#3a1620');
    floor(g, '#5a2230');
    const wave = Math.sin(p * TAU * 2) > 0 ? 1 : 0;
    npc(g, 11, 11, color, { arms: 'wave', armR: wave, antenna: wave ? '#ff5a5a' : '#ffe08a' });
    // Question mark, blinking
    const c = Math.sin(p * TAU * 2) > 0 ? '#ffd24a' : '#ff8a5a';
    r(g, 24, 2, 4, 1, c);
    r(g, 27, 3, 1, 2, c);
    r(g, 25, 5, 2, 1, c);
    r(g, 25, 6, 1, 1, c);
    r(g, 25, 8, 1, 1, c);
  },

  cheering(g, color, p) {
    r(g, 0, 0, 32, 32, '#17402a');
    floor(g, '#256b43');
    const jump = Math.round(Math.abs(Math.sin(p * TAU)) * 6);
    // Shadow shrinks during the jump
    r(g, 12 + jump / 3, 28, 8 - (jump / 3) * 2, 1, '#123020');
    npc(g, 11, 10 - jump, color, { eyes: 'happy', arms: 'up' });
    // Confetti falls in whole multiples of the loop – so it repeats seamlessly
    const colors = ['#ffd24a', '#ff5a8a', '#5ac8ff', '#b070ff', '#ffffff'];
    for (let i = 0; i < 16; i++) {
      const speed = 1 + (i % 2);
      const y = ((i * 13) % 30 + p * 32 * speed) % 32;
      const x = ((i * 37) % 32) + (Math.sin(p * TAU + i) > 0 ? 1 : 0);
      r(g, x % 32, y, 1, 1, colors[i % colors.length]);
    }
  },

  sleeping(g, color, p) {
    r(g, 0, 0, 32, 32, '#0a0e22');
    // Moon and twinkling stars
    r(g, 3, 3, 5, 5, '#f4e9b0');
    r(g, 5, 3, 3, 3, '#0a0e22');
    [[14, 4], [22, 2], [28, 7], [18, 10], [9, 12]].forEach(([x, y], i) => {
      r(g, x, y, 1, 1, Math.sin(p * TAU + i * 1.7) > 0 ? '#ffffff' : '#56608a');
    });
    floor(g, '#151b3a');
    // lying in bed: pillow, head, blanket rises and falls
    const breath = Math.sin(p * TAU) > 0 ? 1 : 0;
    r(g, 3, 24, 9, 3, '#e8ecf5');
    r(g, 5, 18, 10, 8, color);
    r(g, 5, 18, 10, 1, shade(color, 1.25));
    r(g, 7, 22, 2, 1, '#2a1a10');
    r(g, 11, 22, 2, 1, '#2a1a10');
    r(g, 14, 21 - breath, 15, 6 + breath, '#3c5aa8');
    r(g, 14, 21 - breath, 15, 1, '#5a7ad0');
    // Zzz rises up
    for (let i = 0; i < 3; i++) {
      const q = (p + i / 3) % 1;
      const x = 16 + q * 9;
      const y = 15 - q * 12;
      const size = q < 0.5 ? 1 : 2;
      g.globalAlpha = 1 - q * 0.8;
      r(g, x, y, 3 * size, size, '#cfd8ff');
      r(g, x + size, y + size, size, size, '#cfd8ff');
      r(g, x, y + 2 * size, 3 * size, size, '#cfd8ff');
      g.globalAlpha = 1;
    }
  },

  reading(g, color, p) {
    r(g, 0, 0, 32, 32, '#2a1d14');
    // Bookshelf
    const spines = ['#b0413e', '#3e7ab0', '#4c9a5a', '#c9a23a', '#7a4cb0', '#b06a3e'];
    for (const shelf of [0, 8]) {
      let x = 0;
      for (let i = 0; x < 32; i++) {
        const w = 2 + ((i * 7 + shelf) % 2);
        const h = 5 + ((i * 3 + shelf) % 2);
        r(g, x, shelf + 6 - h, w, h, spines[(i + shelf) % spines.length]);
        x += w;
      }
      r(g, 0, shelf + 6, 32, 1, '#5a3d28');
    }
    // Character behind the desk, eyes scanning across the lines
    const scan = Math.round(Math.sin(p * TAU * 2));
    npc(g, 11, 9, color, { look: { x: scan, y: 1 }, arms: 'front', legs: false });
    // Desk with an open book
    r(g, 3, 24, 26, 8, '#6b4a30');
    r(g, 3, 24, 26, 1, '#8a6240');
    r(g, 7, 19, 9, 6, '#f2ead8');
    r(g, 16, 19, 9, 6, '#f2ead8');
    r(g, 15, 19, 2, 6, '#c8bfa8');
    for (let i = 0; i < 3; i++) {
      r(g, 8, 20 + i * 2 - 0, 6, 1, '#9a917c');
      r(g, 18, 20 + i * 2, 6, 1, '#9a917c');
    }
    // a page turns from right to left in the last quarter of the loop
    if (p >= 0.75) {
      const q = (p - 0.75) * 4;
      const x = 24 - q * 16;
      r(g, Math.min(x, 16), 18, Math.abs(16 - x) + 1, 6, '#ffffff');
    }
  },

  coding(g, color, p, k, n) {
    r(g, 0, 0, 32, 32, '#101820');
    r(g, 0, 22, 32, 10, '#0c1218');
    // Character sits on the left, looks at the screen, types with alternating hands
    const hit = k % 2;
    npc(g, 3, 8, color, { look: { x: 1, y: 0 }, arms: 'front', armL: hit, armR: 1 - hit, legs: false });
    // Screen with scrolling code
    r(g, 15, 5, 16, 13, '#39424e');
    r(g, 16, 6, 14, 11, '#06120c');
    const lines = 8;
    const offset = Math.floor(p * lines);
    const palette = ['#5fe08a', '#5ac8ff', '#ffd24a', '#5fe08a'];
    for (let row = 0; row < 5; row++) {
      const j = (row + offset) % lines;
      const indent = (j * 3) % 3;
      const len = 3 + ((j * 5) % 7);
      r(g, 17 + indent, 7 + row * 2, Math.min(len, 12 - indent), 1, palette[j % palette.length]);
    }
    if (k % 4 < 2) r(g, 28, 15, 1, 1, '#ffffff'); // cursor
    r(g, 22, 18, 3, 2, '#39424e');
    // Table and keyboard
    r(g, 0, 20, 32, 2, '#6b4a30');
    r(g, 0, 20, 32, 1, '#8a6240');
    r(g, 2, 19, 12, 1, '#c8cdd6');
    r(g, 3 + hit * 6, 19, 2, 1, '#ffffff');
  },
};

export default {
  name: { en: 'Claude / Codex NPC (pixel)', de: 'Claude / Codex NPC (gezeichnet)' },
  frames: 16,
  delay: 120,
  interval: 500,   // how often the state is checked
  sendGap: 4000,   // the next loop is sent no sooner than this after the last send
  font: false,     // draws no text: no font selection
  choices: { agent: ['Claude', 'Codex'] },
  options: { agent: 'Claude', color: '#e08a4a', sleepAfter: 120, cheerFor: 30 },
  labels: { agent: { en: 'Source', de: 'Quelle' }, color: { en: 'Color', de: 'Farbe' }, sleepAfter: { en: 'Sleep after (s)', de: 'Schlafen nach (s)' }, cheerFor: { en: 'Cheer for (s)', de: 'Jubeln für (s)' } },

  state(ctx) {
    const c = ctx.options.agent === 'Codex' ? ctx.codex : ctx.claude;
    if (!c.updatedAt) return 'sleeping';
    const idle = (ctx.now.getTime() - c.updatedAt) / 1000;
    const sleepAfter = Number(ctx.options.sleepAfter) || 120;
    if (c.state === 'working') {
      // a "working" session that hasn't reported anything for a long time is probably gone
      if (idle > Math.max(sleepAfter, 600)) return 'sleeping';
      if (CODE.test(c.tool)) return 'coding';
      if (c.tool && RESEARCH.test(c.tool)) return 'reading';
      return 'thinking';
    }
    if (idle > sleepAfter) return 'sleeping';
    if (c.state === 'waiting') return 'waiting';
    if (c.state === 'done' && idle < (Number(ctx.options.cheerFor) || 30)) return 'cheering';
    return 'standing';
  },

  drawFrame(g, ctx, state, k, n) {
    (SCENES[state] ?? SCENES.standing)(g, String(ctx.options.color), k / n, k, n);
  },
};
