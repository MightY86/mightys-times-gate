import crypto from 'node:crypto';

const channelId = /^UC[\w-]{22}$/;
export function youtubeChannel(value: string): string | undefined {
  let name = String(value).trim();
  if (/^(https?:\/\/)?((www|m)\.)?youtube\.com\//i.test(name)) {
    try {
      const url = new URL(/^https?:/i.test(name) ? name : 'https://' + name);
      const [, first, second] = decodeURIComponent(url.pathname).split('/');
      name = first === 'channel' ? second ?? '' : first.startsWith('@') ? first : '';
    } catch { return; }
  }
  if (channelId.test(name)) return name;
  if (!/^@[\p{L}\p{M}\p{N}_.·-]{1,60}$/u.test(name) || name.toLowerCase() === '@your-channel') return;
  return name;
}

export type ChannelStats = { id: string; title: string; count: number; at: number; today: number; gain: number };
type Result = Partial<ChannelStats> & { error?: string };
type History = Record<string, { day: string; first: number; last: number; at: number }>;

/** Reuse one request across screens, redraws and station template refreshes. */
export class YoutubeStats {
  private cache = new Map<string, { at: number; result: Promise<Result> }>();
  constructor(private key: () => string, private history: History, private save: (history: History) => void) {}

  clear() { this.cache.clear(); }

  async read(value: string, seconds: number): Promise<Result> {
    const channel = youtubeChannel(value);
    if (!channel) return { error: 'channel' };
    const period = Math.min(3600, Math.max(30, Number(seconds) || 60)) * 1000;
    const cached = this.cache.get(channel);
    if (cached && Date.now() - cached.at < period) return cached.result;
    const key = this.key();
    if (!key) return { error: 'key' };
    const result = this.fetch(channel, key).catch(() => ({ error: 'offline' }));
    this.cache.set(channel, { at: Date.now(), result });
    return result;
  }

  private async fetch(channel: string, key: string): Promise<Result> {
    const query = new URLSearchParams({
      part: 'snippet,statistics', fields: 'items(id,snippet/title,statistics(subscriberCount,hiddenSubscriberCount))',
      [channelId.test(channel) ? 'id' : 'forHandle']: channel,
    });
    const response = await fetch('https://www.googleapis.com/youtube/v3/channels?' + query, {
      headers: { 'X-Goog-Api-Key': key }, redirect: 'error', signal: AbortSignal.timeout(10000),
    });
    const data: any = await response.json();
    if (!response.ok) {
      const reason = data?.error?.errors?.[0]?.reason ?? '';
      if (response.status === 429 || /quota|limit/i.test(reason)) return { error: 'quota' };
      return { error: response.status >= 500 ? 'offline' : 'denied' };
    }
    const item = data?.items?.[0];
    if (!item || !channelId.test(item.id)) return { error: 'missing' };
    const count = Number(item.statistics?.subscriberCount);
    if (item.statistics?.hiddenSubscriberCount || !Number.isSafeInteger(count) || count < 0) return { error: 'hidden' };
    const now = new Date();
    const day = now.toDateString();
    const at = now.getTime();
    const previous = this.history[item.id];
    const first = previous?.day === day ? previous.first : count;
    const gain = previous ? Math.max(0, count - previous.last) : 0;
    if (!previous || previous.day !== day || previous.last !== count) {
      this.history[item.id] = { day, first, last: count, at };
      for (const [id, record] of Object.entries(this.history)) if (at - record.at > 28 * 86400000) delete this.history[id];
      this.save(this.history);
    }
    return { id: item.id, title: item.snippet?.title || channel, count, today: count - first, gain, at };
  }
}

// Only the paired ESP32 can decrypt the credential. Bind it to the exact
// channel ID so a different template cannot repurpose it for another channel.
export function youtubeSource(id: string, key: string, pairing: string): string {
  if (!channelId.test(id) || !key || !/^[a-f0-9]{64}$/.test(pairing)) throw new Error('Invalid station data');
  const secret = crypto.createHmac('sha256', pairing).update('timesgate:youtube:v1').digest();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', secret, iv);
  cipher.setAAD(Buffer.from(id));
  const body = Buffer.concat([iv, cipher.update(key), cipher.final(), cipher.getAuthTag()]);
  return id + ':' + body.toString('hex');
}
