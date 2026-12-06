// CPU and RAM load of the PC, redrawn every 10 s.
const CYAN = '#00f0ff';
const PINK = '#ff2a6d';
const YELLOW = '#fcee0a';
const GREEN = '#39ff14';
const DIM = '#5a6b7a';

function glow(g, color, blur) {
  g.shadowColor = color;
  g.shadowBlur = blur;
}

function cyberpunk(g, ctx) {
  const f = ctx.font;
  const cpu = Math.min(1, Math.max(0, ctx.sys.cpu));
  const ram = Math.min(1, Math.max(0, ctx.sys.memUsed / ctx.sys.memTotal));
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

  // Header: yellow label, lamp on the right (green / yellow from 70 % / pink from 90 %)
  g.fillStyle = YELLOW;
  g.beginPath();
  g.moveTo(6, 6); g.lineTo(74, 6); g.lineTo(82, 14); g.lineTo(82, 19); g.lineTo(6, 19); g.closePath();
  g.fill();
  g.fillStyle = '#000';
  g.font = `bold 10px "${f}"`;
  g.fillText('> SYSTEM', 9, 7);
  const peak = Math.max(cpu, ram);
  g.fillStyle = peak >= 0.9 ? PINK : peak >= 0.7 ? YELLOW : GREEN;
  glow(g, g.fillStyle, 6);
  g.fillRect(112, 8, 8, 8);
  glow(g, 'transparent', 0);

  // Segmented bars
  const bar = (label, value, y, color) => {
    g.textAlign = 'left';
    g.fillStyle = DIM;
    g.font = `bold 10px "${f}"`;
    g.fillText(label, 8, y + 3);
    g.textAlign = 'right';
    g.fillStyle = color;
    g.font = `bold 15px "${f}"`;
    glow(g, color, 6);
    g.fillText(`${Math.round(value * 100)} %`, 120, y - 2);
    glow(g, 'transparent', 0);
    const n = 19;
    const lit = Math.round(value * n);
    for (let i = 0; i < n; i++) {
      const on = i < lit;
      g.fillStyle = on ? color : '#16202a';
      if (on && i === lit - 1) glow(g, color, 6);
      g.fillRect(8 + i * 6, y + 17, 4, 12);
      glow(g, 'transparent', 0);
    }
  };
  bar('CPU', cpu, 26, CYAN);
  bar('RAM', ram, 63, PINK);

  // Footer: memory in use
  const gb = (b) => (b / 1073741824).toFixed(1).replace('.', ',');
  g.textAlign = 'left';
  g.fillStyle = DIM;
  g.font = `10px "${f}"`;
  g.fillText(`// ${gb(ctx.sys.memUsed)} / ${gb(ctx.sys.memTotal)} GB`, 8, 102);

  // Scanlines
  g.fillStyle = 'rgba(0,0,0,0.22)';
  for (let y = 0; y < 128; y += 3) g.fillRect(0, y, 128, 1);
}

export default {
  name: 'System',
  interval: 10000,
  sendGap: 10000,
  options: { theme: 'Cyberpunk' },
  choices: { theme: ['Simple', 'Cyberpunk'] },
  labels: { theme: 'Theme' },

  draw(g, ctx) {
    if (ctx.options.theme === 'Cyberpunk') return cyberpunk(g, ctx);
    const bar = (label, value, y, color) => {
      g.fillStyle = '#9a9ca5';
      g.font = `13px "${ctx.font}"`;
      g.textBaseline = 'top';
      g.textAlign = 'left';
      g.fillText(label, 6, y);
      g.textAlign = 'right';
      g.fillStyle = '#fff';
      g.fillText(`${Math.round(value * 100)} %`, 122, y);
      g.fillStyle = '#24262d';
      g.fillRect(6, y + 20, 116, 12);
      g.fillStyle = color;
      g.fillRect(6, y + 20, 116 * Math.min(1, value), 12);
    };
    bar('CPU', ctx.sys.cpu, 18, '#30c0ff');
    bar('RAM', ctx.sys.memUsed / ctx.sys.memTotal, 70, '#b070ff');
  },
};
