// Einfachstes Beispiel: fester Text mit einstellbarer Farbe und Größe.
export default {
  name: 'Text',
  interval: 1000,  // gesendet wird nur, wenn sich Text oder Optionen ändern
  sendGap: 1000,
  options: { text: 'Hallo Times Gate', farbe: '#ffd24a', groesse: 22 },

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
