// Simplest example: fixed text with configurable color and size.
export default {
  name: 'Text',
  interval: 1000,  // only sent when the text or options change
  sendGap: 1000,
  options: { text: 'Hello Times Gate', farbe: '#ffd24a', groesse: 22 },
  labels: { text: 'Text', farbe: { en: 'Color', de: 'Farbe' }, groesse: { en: 'Size', de: 'Größe' } },

  draw(g, ctx) {
    const size = Number(ctx.options.groesse) || 22;
    g.font = `bold ${size}px "${ctx.font}"`;
    g.fillStyle = ctx.options.farbe;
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
