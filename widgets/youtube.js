// Subscriber count. Credentials stay in the app, never in the screen options.
const texts = {
  en: {
    subs: 'SUBSCRIBERS', today: 'today', goal: 'GOAL', key: 'Add API key', channel: 'Set @channel',
    missing: 'Channel not found', hidden: 'Count hidden', denied: 'Check API key', quota: 'Quota reached',
    offline: 'Offline', upgrade: 'Update app', new: 'NEW SUBS',
  },
  de: {
    subs: 'ABONNENTEN', today: 'heute', goal: 'ZIEL', key: 'API-Key eingeben', channel: '@Kanal wählen',
    missing: 'Kanal fehlt', hidden: 'Zahl verborgen', denied: 'API-Key prüfen', quota: 'Limit erreicht',
    offline: 'Offline', upgrade: 'App aktualisieren', new: 'NEUE ABOS',
  },
};
const period = ctx => Math.min(3600, Math.max(30, Number(ctx.options.seconds) || 60));
const font = (ctx, px) => 'bold ' + px + 'px "' + ctx.font + '"';
const neon = ctx => ctx.options.theme === 'Cyberpunk';
const CYAN = '#00f0ff';
const accent = ctx => neon(ctx) ? CYAN : '#ff424e';

function goal(count, custom) {
  if (Number(custom) > 0) return Math.ceil(Number(custom));
  for (const n of [50, 100, 250, 500, 1000]) if (count < n) return n;
  const step = 10 ** Math.floor(Math.log10(count));
  return [2, 5, 10].find(n => n * step > count) * step;
}

function label(g, ctx, text, y, size, color, width = 114, x = 64) {
  g.font = font(ctx, size);
  g.textBaseline = 'middle';
  g.textAlign = 'center';
  g.fillStyle = color;
  g.fillText(String(text), x, y, width);
}

function cyberFrame(g) {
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
  g.shadowColor = CYAN;
  g.shadowBlur = 6;
  g.beginPath();
  g.moveTo(10.5, 1.5); g.lineTo(126.5, 1.5); g.lineTo(126.5, 117.5); g.lineTo(117.5, 126.5);
  g.lineTo(1.5, 126.5); g.lineTo(1.5, 10.5); g.closePath();
  g.stroke();
  g.shadowColor = 'transparent';
  g.shadowBlur = 0;
}

function backdrop(g, ctx, name) {
  const cyber = neon(ctx);
  if (cyber) cyberFrame(g);
  else {
    g.fillStyle = '#0c0c0e';
    g.fillRect(0, 0, 128, 128);
  }
  g.fillStyle = '#ff173b';
  g.beginPath();
  g.roundRect(24, 8, 21, 14, 4);
  g.fill();
  g.fillStyle = 'white';
  g.beginPath();
  g.moveTo(32, 11); g.lineTo(39, 15); g.lineTo(32, 19); g.fill();
  label(g, ctx, 'YouTube', 15, 14, '#fff', 58, 76);
  label(g, ctx, name, 34, 13, cyber ? '#ff649b' : '#e5e5ea');
}

function bar(g, ctx, ratio) {
  g.fillStyle = '#283143';
  g.fillRect(10, 98, 108, 6);
  g.fillStyle = accent(ctx);
  g.fillRect(10, 98, Math.round(108 * Math.min(1, ratio)), 6);
  if (neon(ctx)) {
    g.fillStyle = '#080d20';
    for (let x = 18; x < 118; x += 9) g.fillRect(x, 98, 1, 6);
  }
}

export default {
  name: { en: 'YouTube Subscribers', de: 'YouTube-Abos' },
  interval: 1000,
  sendGap: 1000,
  options: { channel: '@your-channel', theme: 'Cyberpunk', seconds: 60, target: 0, celebrate: true, green: false },
  choices: { theme: ['Simple', 'Cyberpunk'] },
  labels: {
    channel: { en: 'Channel', de: 'Kanal' }, theme: 'Theme',
    seconds: { en: 'Refresh (s)', de: 'Abruf (s)' }, target: { en: 'Goal (0 = auto)', de: 'Ziel (0 = auto)' },
    celebrate: { en: 'Confetti', de: 'Konfetti' }, green: { en: 'Green light', de: 'Grünes Licht' },
  },
  async draw(g, ctx) {
    const t = texts[ctx.lang] ?? texts.en;
    const channel = String(ctx.options.channel).trim();
    const state = ctx.state;
    const now = ctx.now.getTime();
    const seconds = period(ctx);
    if (state.channel !== channel) Object.assign(state, { channel, data: null, next: 0, until: 0 });
    if (now >= state.next || state.seconds !== seconds) {
      state.next = now + seconds * 1000;
      state.seconds = seconds;
      const data = ctx.youtube ? await ctx.youtube(channel, seconds) : { error: 'upgrade' };
      if (state.channel !== channel) return;
      state.error = data.error;
      if (!data.error) {
        if (data.gain && data.at !== state.data?.at && now - data.at < 10000) {
          state.until = now + 6500;
        }
        state.data = data;
      } else if (data.error !== 'offline' && data.error !== 'quota') state.data = null;
    }
    const data = state.data;
    backdrop(g, ctx, data?.title || channel);
    if (!data) {
      label(g, ctx, t[state.error] || t.offline, 72, 14, accent(ctx));
      return;
    }
    const { count, today } = data;
    const target = goal(count, ctx.options.target);
    const celebrating = ctx.options.celebrate && now < state.until;
    g.save();
    if (neon(ctx)) { g.shadowBlur = 8; g.shadowColor = '#13aada'; }
    label(g, ctx, count.toLocaleString(ctx.locale), 61, 39, neon(ctx) ? accent(ctx) : '#fff');
    g.restore();
    label(g, ctx, celebrating ? '+' + data.gain + ' ' + t.new : t.subs, 86, 11, celebrating ? '#56ffa5' : '#e1e7f2');
    bar(g, ctx, count / target);
    if (state.error) label(g, ctx, t[state.error], 115, 11, '#ffc868');
    else {
      label(g, ctx, t.goal + ' ' + target.toLocaleString(ctx.locale), 115, 10, '#e1e7f2', 55, 35);
      label(g, ctx, (today >= 0 ? '+' : '') + today + ' ' + t.today, 115, 10, today >= 0 ? '#56ffa5' : '#ff8895', 50, 93);
    }
    if (celebrating) {
      for (let i = 0; i < 16; i++) {
        g.fillStyle = ['#fcdf50', '#ff4988', '#03dbfe', '#76ff96'][i % 4];
        g.fillRect(i % 2 ? 110 + i % 11 : 6 + i % 11, (i * 31 + Math.floor(now / 1000) * 17) % 104 + 9, 3, 5);
      }
    }
  },
  async station(g, ctx) {
    if (!ctx.youtube) return null;
    const data = await ctx.youtube(ctx.options.channel, period(ctx), true);
    if (!data.source) return null;
    const t = texts[ctx.lang] ?? texts.en;
    return {
      sources: [{
        type: 'youtube', name: 'yt', url: data.source, every: period(ctx),
        fields: { subs: { path: 'items.0.statistics.subscriberCount', chars: '0123456789' } },
        initial: { subs: data.count, at: Math.floor(data.at / 1000) },
      }],
      background(bg) {
        backdrop(bg, ctx, data.title);
        label(bg, ctx, t.subs, 89, 11, '#e1e7f2');
        bg.fillStyle = accent(ctx); bg.fillRect(34, 100, 60, 2);
      },
      items: [
        { x: 64, align: 'center', w: 116, runs: [{ text: '{yt.subs}', font: font(ctx, data.count < 10000 ? 35 : 21), color: neon(ctx) ? accent(ctx) : '#fff', baseline: 'middle', y: 62 }] },
        { x: 64, align: 'center', runs: [{ text: '{yt.at}', font: font(ctx, 11), color: '#b4c6de', baseline: 'middle', y: 114 }] },
      ],
    };
  },
};
