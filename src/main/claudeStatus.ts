// Receives Claude Code hook events over HTTP (POST /claude) and
// derives from them what the agent is currently doing.

import http from 'node:http';
import path from 'node:path';

export interface ClaudeStatus {
  state: 'idle' | 'working' | 'waiting' | 'done';
  /** What is happening right now, e.g. "Reading main.ts" or a command's description. */
  activity: string;
  /** Current step of the task list, if known. */
  step: string;
  project: string;
  tool: string;
  updatedAt: number;
  sessions: number;
}

interface Session {
  status: ClaudeStatus;
  plan: string[];
  planIndex: number;
}

const base = (p: unknown) => (typeof p === 'string' && p ? path.basename(p) : '');
const short = (s: unknown, n = 80) => {
  const t = String(s ?? '').replace(/\s+/g, ' ').trim();
  return t.length > n ? t.slice(0, n - 1) + '…' : t;
};

export type Lang = 'en' | 'de';

const TEXT = {
  en: {
    read: 'Reading', edit: 'Editing', grep: (p: string) => `Searching "${p}"`, glob: 'Finding files', web: 'Web search:',
    fetch: 'Reading page', ask: 'Asking a question', thinking: 'Thinking …', waiting: 'Waiting for you', done: 'Done',
  },
  de: {
    read: 'Lese', edit: 'Bearbeite', grep: (p: string) => `Suche „${p}“`, glob: 'Suche Dateien', web: 'Websuche:',
    fetch: 'Lese Webseite', ask: 'Stellt eine Frage', thinking: 'Denkt nach …', waiting: 'Wartet auf dich', done: 'Fertig',
  },
};

function describeTool(tool: string, input: any, lang: Lang): string {
  const t = TEXT[lang];
  input = input ?? {};
  switch (tool) {
    case 'Bash':
    case 'PowerShell':
      return short(input.description || input.command);
    case 'Read':
      return `${t.read} ${base(input.file_path)}`;
    case 'Edit':
    case 'Write':
    case 'NotebookEdit':
      return `${t.edit} ${base(input.file_path || input.notebook_path)}`;
    case 'Grep':
      return t.grep(short(input.pattern, 40));
    case 'Glob':
      return `${t.glob} ${short(input.pattern, 40)}`;
    case 'WebSearch':
      return `${t.web} ${short(input.query, 60)}`;
    case 'WebFetch':
      return `${t.fetch} ${short(input.url, 60)}`;
    case 'Agent':
    case 'Task':
      return `Subagent: ${short(input.description, 60)}`;
    case 'Skill':
      return `Skill ${short(input.skill, 40)}`;
    case 'AskUserQuestion':
      return t.ask;
  }
  const hint = input.action_summary || input.description || input.title;
  // mcp__server__tool_name -> "tool name"
  const pretty = tool.replace(/^mcp__.*?__/, '').replace(/_/g, ' ');
  return hint ? short(hint) : pretty;
}

export class ClaudeStatusServer {
  private sessions = new Map<string, Session>();
  private latest: ClaudeStatus = {
    state: 'idle', activity: '', step: '', project: '', tool: '', updatedAt: 0, sessions: 0,
  };
  private server?: http.Server;

  constructor(
    private onChange: (s: ClaudeStatus) => void,
    private getLang: () => Lang = () => 'en',
  ) {}

  private get text() {
    return TEXT[this.getLang() === 'de' ? 'de' : 'en'];
  }

  get status(): ClaudeStatus {
    return this.latest;
  }

  listen(port: number): void {
    this.server = http.createServer((req, res) => {
      if (req.method !== 'POST' || req.url !== '/claude') {
        res.writeHead(404).end();
        return;
      }
      let body = '';
      req.on('data', (c) => (body += c));
      req.on('end', () => {
        res.writeHead(204).end();
        try {
          this.handle(JSON.parse(body));
        } catch {
          /* ignore malformed event */
        }
      });
    });
    this.server.on('error', (e) => console.error('[claude] server error:', e.message));
    this.server.listen(port, '127.0.0.1', () => console.log(`[claude] hook receiver on 127.0.0.1:${port}`));
  }

  private handle(ev: any): void {
    const id: string = ev.session_id || 'default';
    const event: string = ev.hook_event_name || '';
    if (event === 'SessionEnd') {
      this.sessions.delete(id);
      const rest = [...this.sessions.values()].sort((a, b) => b.status.updatedAt - a.status.updatedAt)[0];
      this.publish(rest ? rest.status : { ...this.latest, state: 'idle', activity: '', step: '', tool: '', updatedAt: Date.now() });
      return;
    }

    let s = this.sessions.get(id);
    if (!s) {
      s = {
        status: { state: 'idle', activity: '', step: '', project: '', tool: '', updatedAt: 0, sessions: 0 },
        plan: [],
        planIndex: -1,
      };
      this.sessions.set(id, s);
    }
    const st = s.status;
    if (ev.cwd) st.project = base(ev.cwd);
    st.updatedAt = Date.now();

    switch (event) {
      case 'UserPromptSubmit':
        st.state = 'working';
        st.activity = this.text.thinking;
        st.tool = '';
        st.step = '';
        s.plan = [];
        s.planIndex = -1;
        break;
      case 'PreToolUse': {
        const tool: string = ev.tool_name || '';
        st.state = 'working';
        st.tool = tool;
        if (tool.endsWith('update_plan')) {
          this.trackPlan(s, ev.tool_input);
        } else {
          st.activity = describeTool(tool, ev.tool_input, this.getLang() === 'de' ? 'de' : 'en');
        }
        break;
      }
      case 'PostToolUse':
        st.state = 'working';
        break;
      case 'Notification':
        st.state = 'waiting';
        st.activity = short(ev.message || this.text.waiting, 80);
        break;
      case 'Stop':
        st.state = 'done';
        st.activity = this.text.done;
        st.tool = '';
        break;
      case 'SessionStart':
        st.state = 'idle';
        st.activity = '';
        break;
      default:
        return;
    }
    this.publish(st);
  }

  /** Track the desktop app's task list so the current step can be shown. */
  private trackPlan(s: Session, input: any): void {
    if (!input) return;
    if (Array.isArray(input.items)) {
      s.plan = input.items.map((i: any) => String(i.content ?? ''));
      s.planIndex = input.items.findIndex((i: any) => i.status === 'in_progress');
    } else if (input.advance) {
      s.planIndex = Math.min(s.planIndex + 1, s.plan.length - 1);
    } else if (typeof input.start === 'number') {
      s.planIndex = input.start - 1;
    }
    s.status.step = s.plan[s.planIndex] ?? '';
  }

  private publish(st: ClaudeStatus): void {
    this.latest = { ...st, sessions: this.sessions.size };
    this.onChange(this.latest);
  }
}
