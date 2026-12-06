// Nimmt Claude-Code-Hook-Ereignisse per HTTP entgegen (POST /claude) und
// leitet daraus ab, was der Agent gerade tut.

import http from 'node:http';
import path from 'node:path';

export interface ClaudeStatus {
  state: 'idle' | 'working' | 'waiting' | 'done';
  /** Was gerade passiert, z.B. "Lese main.ts" oder die Beschreibung eines Befehls. */
  activity: string;
  /** Aktueller Schritt der Aufgabenliste, falls bekannt. */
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

function describeTool(tool: string, input: any): string {
  input = input ?? {};
  switch (tool) {
    case 'Bash':
    case 'PowerShell':
      return short(input.description || input.command);
    case 'Read':
      return `Lese ${base(input.file_path)}`;
    case 'Edit':
    case 'Write':
    case 'NotebookEdit':
      return `Bearbeite ${base(input.file_path || input.notebook_path)}`;
    case 'Grep':
      return `Suche „${short(input.pattern, 40)}“`;
    case 'Glob':
      return `Suche Dateien ${short(input.pattern, 40)}`;
    case 'WebSearch':
      return `Websuche: ${short(input.query, 60)}`;
    case 'WebFetch':
      return `Lese Webseite ${short(input.url, 60)}`;
    case 'Agent':
    case 'Task':
      return `Subagent: ${short(input.description, 60)}`;
    case 'Skill':
      return `Skill ${short(input.skill, 40)}`;
    case 'AskUserQuestion':
      return 'Stellt eine Frage';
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

  constructor(private onChange: (s: ClaudeStatus) => void) {}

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
          /* kaputtes Ereignis ignorieren */
        }
      });
    });
    this.server.on('error', (e) => console.error('[claude] Server-Fehler:', e.message));
    this.server.listen(port, '127.0.0.1', () => console.log(`[claude] Hook-Empfänger auf 127.0.0.1:${port}`));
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
        st.activity = 'Denkt nach …';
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
          st.activity = describeTool(tool, ev.tool_input);
        }
        break;
      }
      case 'PostToolUse':
        st.state = 'working';
        break;
      case 'Notification':
        st.state = 'waiting';
        st.activity = short(ev.message || 'Wartet auf dich', 80);
        break;
      case 'Stop':
        st.state = 'done';
        st.activity = 'Fertig';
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

  /** Aufgabenliste der Desktop-App mitlesen, damit der aktuelle Schritt angezeigt werden kann. */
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
