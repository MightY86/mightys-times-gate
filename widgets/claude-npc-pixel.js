// Ein kleiner NPC, der zeigt, was Claude gerade tut – je Zustand eine Endlosschleife:
//   schlaeft  – länger nichts passiert          jubelt – gerade fertig geworden
//   liest     – recherchiert (lesen, suchen)    codet  – schreibt Code / führt Befehle aus
//   denkt     – arbeitet, aber ohne Werkzeug    wartet – braucht deine Eingabe
//   steht     – bereit
// Gezeichnet wird auf einem 32x32-Raster (ein Rasterpunkt = 4 Pixel).

const S = 4;
const TAU = Math.PI * 2;
const CODE = /^(Edit|Write|NotebookEdit|Bash|PowerShell)$/;
const RESEARCH = /^(Read|Grep|Glob|WebSearch|WebFetch|Agent|Task|ToolSearch|Skill)$|browser|read|search|find|navigate|get_page|screenshot|list/i;

const r = (g, x, y, w, h, color) => {
  g.fillStyle = color;
  g.fillRect(Math.round(x) * S, Math.round(y) * S, Math.round(w) * S, Math.round(h) * S);
};

/** Farbe abdunkeln (f < 1) oder aufhellen (f > 1). */
function shade(hex, f) {
  const n = parseInt(String(hex).slice(1), 16);
  const c = (v) => Math.max(0, Math.min(255, Math.round(v * f)));
  return `rgb(${c(n >> 16)}, ${c((n >> 8) & 255)}, ${c(n & 255)})`;
}

/**
 * Die Figur. (x, y) ist die linke obere Ecke des Kopfes.
 * eyes: 'open' | 'closed' | 'happy'; look: Blickrichtung {x, y}; arms: 'down' | 'up' | 'front' | 'wave'
 */
function npc(g, x, y, color, o = {}) {
  const dark = shade(color, 0.7);
  const light = shade(color, 1.25);
  const look = o.look ?? { x: 0, y: 0 };
  // Beine
  if (o.legs !== false) {
    r(g, x + 2, y + 14, 2, 3, dark);
    r(g, x + 6, y + 14, 2, 3, dark);
  }
  // Körper
  r(g, x + 1, y + 8, 8, 6, dark);
  r(g, x + 3, y + 10, 4, 2, light);
  // Arme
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
  // Kopf mit Antenne
  r(g, x + 4, y - 2, 2, 2, dark);
  r(g, x + 4, y - 3, 2, 1, o.antenna ?? '#ffe08a');
  r(g, x, y, 10, 8, color);
  r(g, x, y, 10, 1, light);
  // Augen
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
    r(g, x + 4, y + 6, 2, 1, '#2a1a10'); // Lächeln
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
  steht(g, color, p, k, n) {
    r(g, 0, 0, 32, 32, '#14303a');
    floor(g, '#1f4a52');
    const bob = Math.sin(p * TAU) > 0.5 ? 1 : 0;
    npc(g, 11, 10 + bob, color, { eyes: k >= n - 2 ? 'closed' : 'open' });
  },

  denkt(g, color, p) {
    r(g, 0, 0, 32, 32, '#1b2440');
    floor(g, '#2a3566');
    npc(g, 8, 10, color, { look: { x: 1, y: -1 } });
    // Gedankenblase mit wandernden Punkten
    r(g, 19, 9, 1, 1, '#ffffff');
    r(g, 20, 7, 2, 2, '#ffffff');
    r(g, 21, 1, 10, 6, '#ffffff');
    r(g, 22, 0, 8, 8, '#ffffff');
    const dots = Math.floor(p * 4);
    for (let i = 0; i < 3; i++) r(g, 23 + i * 2, 3, 1, 2, i < dots ? '#1b2440' : '#c8cde0');
  },

  wartet(g, color, p) {
    r(g, 0, 0, 32, 32, '#3a1620');
    floor(g, '#5a2230');
    const wave = Math.sin(p * TAU * 2) > 0 ? 1 : 0;
    npc(g, 11, 11, color, { arms: 'wave', armR: wave, antenna: wave ? '#ff5a5a' : '#ffe08a' });
    // Fragezeichen, blinkt
    const c = Math.sin(p * TAU * 2) > 0 ? '#ffd24a' : '#ff8a5a';
    r(g, 24, 2, 4, 1, c);
    r(g, 27, 3, 1, 2, c);
    r(g, 25, 5, 2, 1, c);
    r(g, 25, 6, 1, 1, c);
    r(g, 25, 8, 1, 1, c);
  },

  jubelt(g, color, p) {
    r(g, 0, 0, 32, 32, '#17402a');
    floor(g, '#256b43');
    const jump = Math.round(Math.abs(Math.sin(p * TAU)) * 6);
    // Schatten schrumpft beim Sprung
    r(g, 12 + jump / 3, 28, 8 - (jump / 3) * 2, 1, '#123020');
    npc(g, 11, 10 - jump, color, { eyes: 'happy', arms: 'up' });
    // Konfetti fällt in ganzzahligen Vielfachen der Schleife – läuft nahtlos durch
    const colors = ['#ffd24a', '#ff5a8a', '#5ac8ff', '#b070ff', '#ffffff'];
    for (let i = 0; i < 16; i++) {
      const speed = 1 + (i % 2);
      const y = ((i * 13) % 30 + p * 32 * speed) % 32;
      const x = ((i * 37) % 32) + (Math.sin(p * TAU + i) > 0 ? 1 : 0);
      r(g, x % 32, y, 1, 1, colors[i % colors.length]);
    }
  },

  schlaeft(g, color, p) {
    r(g, 0, 0, 32, 32, '#0a0e22');
    // Mond und funkelnde Sterne
    r(g, 3, 3, 5, 5, '#f4e9b0');
    r(g, 5, 3, 3, 3, '#0a0e22');
    [[14, 4], [22, 2], [28, 7], [18, 10], [9, 12]].forEach(([x, y], i) => {
      r(g, x, y, 1, 1, Math.sin(p * TAU + i * 1.7) > 0 ? '#ffffff' : '#56608a');
    });
    floor(g, '#151b3a');
    // liegt im Bett: Kissen, Kopf, Decke hebt und senkt sich
    const breath = Math.sin(p * TAU) > 0 ? 1 : 0;
    r(g, 3, 24, 9, 3, '#e8ecf5');
    r(g, 5, 18, 10, 8, color);
    r(g, 5, 18, 10, 1, shade(color, 1.25));
    r(g, 7, 22, 2, 1, '#2a1a10');
    r(g, 11, 22, 2, 1, '#2a1a10');
    r(g, 14, 21 - breath, 15, 6 + breath, '#3c5aa8');
    r(g, 14, 21 - breath, 15, 1, '#5a7ad0');
    // Zzz steigt auf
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

  liest(g, color, p) {
    r(g, 0, 0, 32, 32, '#2a1d14');
    // Bücherregal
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
    // Figur hinter dem Pult, Blick wandert über die Zeilen
    const scan = Math.round(Math.sin(p * TAU * 2));
    npc(g, 11, 9, color, { look: { x: scan, y: 1 }, arms: 'front', legs: false });
    // Pult mit aufgeschlagenem Buch
    r(g, 3, 24, 26, 8, '#6b4a30');
    r(g, 3, 24, 26, 1, '#8a6240');
    r(g, 7, 19, 9, 6, '#f2ead8');
    r(g, 16, 19, 9, 6, '#f2ead8');
    r(g, 15, 19, 2, 6, '#c8bfa8');
    for (let i = 0; i < 3; i++) {
      r(g, 8, 20 + i * 2 - 0, 6, 1, '#9a917c');
      r(g, 18, 20 + i * 2, 6, 1, '#9a917c');
    }
    // eine Seite blättert im letzten Viertel der Schleife von rechts nach links
    if (p >= 0.75) {
      const q = (p - 0.75) * 4;
      const x = 24 - q * 16;
      r(g, Math.min(x, 16), 18, Math.abs(16 - x) + 1, 6, '#ffffff');
    }
  },

  codet(g, color, p, k, n) {
    r(g, 0, 0, 32, 32, '#101820');
    r(g, 0, 22, 32, 10, '#0c1218');
    // Figur sitzt links, schaut zum Bildschirm, tippt abwechselnd
    const hit = k % 2;
    npc(g, 3, 8, color, { look: { x: 1, y: 0 }, arms: 'front', armL: hit, armR: 1 - hit, legs: false });
    // Bildschirm mit durchlaufendem Code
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
    if (k % 4 < 2) r(g, 28, 15, 1, 1, '#ffffff'); // Cursor
    r(g, 22, 18, 3, 2, '#39424e');
    // Tisch und Tastatur
    r(g, 0, 20, 32, 2, '#6b4a30');
    r(g, 0, 20, 32, 1, '#8a6240');
    r(g, 2, 19, 12, 1, '#c8cdd6');
    r(g, 3 + hit * 6, 19, 2, 1, '#ffffff');
  },
};

export default {
  name: 'Claude-NPC (gezeichnet)',
  frames: 16,
  delay: 120,
  interval: 500,   // so oft wird der Zustand geprüft
  sendGap: 4000,   // frühestens so lange nach dem letzten Senden kommt die nächste Schleife
  options: { farbe: '#e08a4a', schlafNach: 120, jubelDauer: 30 },

  state(ctx) {
    const c = ctx.claude;
    if (!c.updatedAt) return 'schlaeft';
    const idle = (ctx.now.getTime() - c.updatedAt) / 1000;
    const sleepAfter = Number(ctx.options.schlafNach) || 120;
    if (c.state === 'working') {
      // eine "arbeitende" Sitzung, von der lange nichts mehr kam, ist vermutlich weg
      if (idle > Math.max(sleepAfter, 600)) return 'schlaeft';
      if (CODE.test(c.tool)) return 'codet';
      if (c.tool && RESEARCH.test(c.tool)) return 'liest';
      return 'denkt';
    }
    if (idle > sleepAfter) return 'schlaeft';
    if (c.state === 'waiting') return 'wartet';
    if (c.state === 'done' && idle < (Number(ctx.options.jubelDauer) || 30)) return 'jubelt';
    return 'steht';
  },

  drawFrame(g, ctx, state, k, n) {
    (SCENES[state] ?? SCENES.steht)(g, String(ctx.options.farbe), k / n, k, n);
  },
};
