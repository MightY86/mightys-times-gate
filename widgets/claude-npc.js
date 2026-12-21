// Claude NPC: a character shows what Claude is doing right now as an endless loop.
// The loops are GIF files in widgets/claude-npc/ (640x360, the center is cropped to 128x128).

const CODE = /^(Edit|Write|NotebookEdit|Bash|PowerShell)$/;
const RESEARCH = /^(Read|Grep|Glob|WebSearch|WebFetch|Agent|Task|ToolSearch|Skill)$|browser|read|search|find|navigate|get_page|screenshot|list/i;

export default {
  name: 'Claude / Codex NPC',
  interval: 500,   // how often the state is checked
  sendGap: 4000,   // the next loop is sent no sooner than this after the last send
  font: false,     // shows only GIFs: no font selection
  choices: { agent: ['Claude', 'Codex'] },
  options: { agent: 'Claude', sleepAfter: 120 },
  labels: { agent: { en: 'Source', de: 'Quelle' }, sleepAfter: { en: 'Sleep after (s)', de: 'Schlafen nach (s)' } },

  gifs: {
    thinking: 'claude-npc/thinking.gif', // working, without a tool
    reading: 'claude-npc/reading.gif',   // reading, searching, researching
    coding: 'claude-npc/coding.gif',     // editing files, running commands
    waiting: 'claude-npc/waiting.gif',   // needs an answer or approval
    done: 'claude-npc/done.gif',         // task done
    sleeping: 'claude-npc/sleeping.gif', // nothing has happened for a while
  },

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
    return 'done';
  },
};
