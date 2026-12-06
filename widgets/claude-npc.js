// Claude-NPC: ein Charakter zeigt als Endlosschleife, was Claude gerade tut.
// Die Schleifen liegen als GIF-Dateien in widgets/claude-npc/ (640x360, die Mitte wird auf 128x128 zugeschnitten).

const CODE = /^(Edit|Write|NotebookEdit|Bash|PowerShell)$/;
const RESEARCH = /^(Read|Grep|Glob|WebSearch|WebFetch|Agent|Task|ToolSearch|Skill)$|browser|read|search|find|navigate|get_page|screenshot|list/i;

export default {
  name: 'Claude-NPC',
  interval: 500,   // so oft wird der Zustand geprüft
  sendGap: 4000,   // frühestens so lange nach dem letzten Senden kommt die nächste Schleife
  options: { schlafNach: 120 },

  gifs: {
    denkt: 'claude-npc/denkt.gif',       // arbeitet, ohne Werkzeug
    liest: 'claude-npc/liest.gif',       // liest, sucht, recherchiert
    codet: 'claude-npc/codet.gif',       // ändert Dateien, führt Befehle aus
    wartet: 'claude-npc/wartet.gif',     // braucht eine Antwort oder Freigabe
    fertig: 'claude-npc/fertig.gif',     // Auftrag erledigt
    schlaeft: 'claude-npc/schlaeft.gif', // länger nichts passiert
  },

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
    return 'fertig';
  },
};
