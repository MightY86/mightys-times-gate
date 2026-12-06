// Simplest example: fixed text with configurable color and size.
export default {
  name: 'Text',
  interval: 1000,  // only sent when the text or options change
  sendGap: 1000,
  options: { text: 'Hello Times Gate', color: '#ffd24a', size: 22 },
  labels: { text: 'Text', color: { en: 'Color', de: 'Farbe' }, size: { en: 'Size', de: 'Größe' } },

  draw(g, ctx) {
    const size = Number(ctx.options.size) || 22;
    g.font = `bold ${size}px "${ctx.font}"`;
    g.fillStyle = ctx.options.color;
    g.textAlign = 'center';
    g.textBaseline = 'top';
    const lines = ctx.wrap(ctx.options.text, 120);
    let y = (128 - lines.length * (size + 4)) / 2;
    for (const line of lines) {
      g.fillText(line, 64, y);
      y += size + 4;
    }
  },
};
