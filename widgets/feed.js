// Feed reader: the latest 9 headlines of an Atom or RSS feed (RSS 0.91/0.92/1.0/2.0, Atom 1.0),
// three per page. The page flip is baked into the GIF as an animation – the device pages by itself;
// a new image is only sent when the headlines change.
const CYAN = '#00f0ff';
const PINK = '#ff2a6d';
const YELLOW = '#fcee0a';
const DIM = '#5a6b7a';

const PER_PAGE = 3;
const PAGES = 3;
// The Times Gate plays all frames of a GIF at the same rate (it ignores per-frame durations),
// so the hold time is created by repeating identical frames.
const DELAY = 100;      // ms per frame
const T = 5;            // frames per transition → 0.5 s
const HOLD = 95;        // still frames per page → 10 s per page including the transition
const STEP = T + HOLD;

// ---------- Texts ----------

const TEXT = {
  en: {
    empty: ['Enter a feed address', 'under "url"'], loading: ['Loading feed …'], none: ['No entries'],
    xml: 'not a valid feed (XML error)', opml: 'OPML is only a list of feeds – please use the Atom or RSS address',
    noItems: 'no entries (item/entry) found',
  },
  de: {
    empty: ['Feed-Adresse unter', '„url“ eintragen'], loading: ['Lade Feed …'], none: ['Keine Einträge'],
    xml: 'kein gültiger Feed (XML-Fehler)', opml: 'OPML ist nur eine Feed-Liste – bitte die ATOM- oder RSS-Adresse angeben',
    noItems: 'keine Einträge (item/entry) gefunden',
  },
};

/** Parse errors carry a text key, so the message follows the language chosen in the app. */
class FeedError extends Error {}

// ---------- Reading the feed ----------

function clean(text) {
  // Some feeds put HTML (or entities) into the title
  const doc = new DOMParser().parseFromString(String(text ?? ''), 'text/html');
  return (doc.body.textContent ?? '').replace(/\s+/g, ' ').trim();
}

function child(el, ...names) {
  for (const c of el.children) if (names.includes(c.localName)) return c;
  return null;
}

function parseFeed(xml) {
  const doc = new DOMParser().parseFromString(xml, 'application/xml');
  if (doc.getElementsByTagName('parsererror').length) throw new FeedError('xml');
  const root = doc.documentElement;
  if (root.localName === 'opml') throw new FeedError('opml');
  const head = root.localName === 'feed' ? root : doc.getElementsByTagNameNS('*', 'channel')[0];
  const title = head ? clean(child(head, 'title')?.textContent) : '';
  const nodes = [...doc.getElementsByTagNameNS('*', 'item'), ...doc.getElementsByTagNameNS('*', 'entry')];
  const items = nodes
    .map((el, i) => {
      const d = child(el, 'pubDate', 'published', 'updated', 'date', 'issued', 'modified')?.textContent;
      const t = Date.parse(d ?? '');
      return { title: clean(child(el, 'title')?.textContent), time: Number.isNaN(t) ? null : t, i };
    })
    .filter((x) => x.title);
  if (!items.length && !nodes.length) throw new FeedError('noItems');
  // Newest first – by date if all items have one, otherwise in feed order
  if (items.every((x) => x.time != null)) items.sort((a, b) => b.time - a.time || a.i - b.i);
  return { title, items: items.slice(0, PER_PAGE * PAGES).map((x) => x.title) };
}

// ---------- Drawing ----------

function glow(g, color, blur) {
  g.shadowColor = color;
  g.shadowBlur = blur;
}

/** Wraps text to maxWidth, at most maxLines lines, otherwise truncated with "…". */
function wrap(g, text, maxWidth, maxLines) {
  const lines = [];
  let line = '';
  const words = text.split(' ');
  for (let wi = 0; wi < words.length; wi++) {
    let w = words[wi];
    while (g.measureText(w).width > maxWidth && w.length > 1) {
      let n = w.length - 1;
      while (n > 1 && g.measureText(w.slice(0, n)).width > maxWidth) n--;
      if (line) { lines.push(line); line = ''; }
      lines.push(w.slice(0, n));
      w = w.slice(n);
    }
    const test = line ? `${line} ${w}` : w;
    if (g.measureText(test).width > maxWidth && line) { lines.push(line); line = w; } else line = test;
  }
  if (line) lines.push(line);
  if (lines.length > maxLines) {
    let last = lines[maxLines - 1];
    while (last && g.measureText(last + '…').width > maxWidth) last = last.slice(0, -1);
    lines.length = maxLines;
    lines[maxLines - 1] = last.trimEnd() + '…';
  }
  return lines;
}

const AREA_Y = 23;   // content area (animated) from y=23 to y=121
const AREA_H = 98;

/** Draw one page (three headlines) onto its own canvas. */
function renderPage(titles, page, f, neon) {
  const c = new OffscreenCanvas(128, AREA_H);
  const g = c.getContext('2d');
  g.textBaseline = 'top';
  g.textAlign = 'left';
  const block = AREA_H / PER_PAGE;
  for (let j = 0; j < PER_PAGE; j++) {
    const n = page * PER_PAGE + j;
    const text = titles[n];
    if (!text) continue;
    const y = Math.round(j * block);
    if (j > 0) {
      g.fillStyle = neon ? 'rgba(0,240,255,0.25)' : '#33353d';
      for (let x = 8; x < 120; x += 4) g.fillRect(x, y, 2, 1);
    }
    // Number as a vertical label
    g.fillStyle = neon ? PINK : '#9a9ca5';
    g.fillRect(5, y + 3, 2, block - 6);
    g.font = `bold 10px "${f}"`;
    const lines = wrap(g, text, 112, 3);
    g.fillStyle = neon ? '#e8f8ff' : '#fff';
    lines.forEach((l, i) => g.fillText(l, 10, y + 2 + i * 10.5));
  }
  return c;
}

function background(g, ctx, label, page, pages, neon) {
  const f = ctx.font;
  g.textBaseline = 'top';
  g.textAlign = 'left';
  if (neon) {
    const bg = g.createLinearGradient(0, 0, 128, 128);
    bg.addColorStop(0, '#0a0514');
    bg.addColorStop(1, '#03101a');
    g.fillStyle = bg;
    g.fillRect(0, 0, 128, 128);
    g.fillStyle = 'rgba(0,240,255,0.06)';
    for (let x = 0; x < 128; x += 16) g.fillRect(x, 0, 1, 128);
    for (let y = 0; y < 128; y += 16) g.fillRect(0, y, 128, 1);
    g.strokeStyle = CYAN;
    g.lineWidth = 1;
    glow(g, CYAN, 6);
    g.beginPath();
    g.moveTo(10.5, 1.5); g.lineTo(126.5, 1.5); g.lineTo(126.5, 117.5); g.lineTo(117.5, 126.5);
    g.lineTo(1.5, 126.5); g.lineTo(1.5, 10.5); g.closePath();
    g.stroke();
    glow(g, 'transparent', 0);
  } else {
    g.fillStyle = '#000';
    g.fillRect(0, 0, 128, 128);
  }

  // Header: label with the feed name, page indicator on the right
  g.font = `bold 10px "${f}"`;
  let text = `> ${label.toUpperCase()}`;
  while (text.length > 3 && g.measureText(text).width > 76) text = text.slice(0, -1);
  if (neon) {
    g.fillStyle = YELLOW;
    g.beginPath();
    g.moveTo(6, 6); g.lineTo(84, 6); g.lineTo(92, 14); g.lineTo(92, 19); g.lineTo(6, 19); g.closePath();
    g.fill();
    g.fillStyle = '#000';
    g.fillText(text, 9, 7);
  } else {
    g.fillStyle = '#9a9ca5';
    g.fillText(label.toUpperCase().slice(0, 18), 6, 6);
  }
  indicators(g, page, pages, neon);
}

/** Page indicator at the top right. */
function indicators(g, page, pages, neon) {
  for (let p = 0; p < pages; p++) {
    const on = p === page;
    g.fillStyle = on ? (neon ? CYAN : '#fff') : (neon ? '#16303a' : '#33353d');
    if (neon && on) glow(g, CYAN, 6);
    g.fillRect(122 - (pages - p) * 8, 10, 6, 4);
    glow(g, 'transparent', 0);
  }
}

/** Separators and number bars of the three headline blocks (as in renderPage). */
function blocks(g, neon) {
  const block = AREA_H / PER_PAGE;
  for (let j = 0; j < PER_PAGE; j++) {
    const y = AREA_Y + Math.round(j * block);
    if (j > 0) {
      g.fillStyle = neon ? 'rgba(0,240,255,0.25)' : '#33353d';
      for (let x = 8; x < 120; x += 4) g.fillRect(x, y, 2, 1);
    }
    g.fillStyle = neon ? PINK : '#9a9ca5';
    g.fillRect(5, y + 3, 2, block - 6);
  }
}

function scanlines(g) {
  g.fillStyle = 'rgba(0,0,0,0.22)';
  for (let y = 0; y < 128; y += 3) g.fillRect(0, y, 128, 1);
}

function message(g, ctx, label, lines, color, neon) {
  background(g, ctx, label, -1, 0, neon);
  g.textAlign = 'center';
  g.textBaseline = 'top';
  g.font = `bold 10px "${ctx.font}"`;
  const all = lines.flatMap((l) => wrap(g, l, 110, 4));
  g.fillStyle = neon ? color : '#fff';
  all.slice(0, 7).forEach((l, i) => g.fillText(l, 64, 40 + i * 12));
  if (neon) scanlines(g);
}

// Pages are rendered only once per state and reused for all frames
let pageCache = { key: '', pages: [] };

export default {
  name: { en: 'Feed Reader', de: 'Feedreader' },
  interval: 1000,
  sendGap: 5000,
  frames: PAGES * STEP,
  delay: DELAY,
  options: { url: '', title: '', refreshMinutes: 10, theme: 'Cyberpunk' },
  choices: { theme: ['Simple', 'Cyberpunk'] },
  labels: { url: 'URL', title: { en: 'Title', de: 'Titel' }, refreshMinutes: { en: 'Refresh (min)', de: 'Abruf alle (min)' }, theme: 'Theme' },

  /** Fetches the feed in the background; the state is the current headlines – only new ones trigger a send. */
  state(ctx) {
    const s = ctx.state;
    const url = String(ctx.options.url ?? '').trim();
    if (!url) return 'empty';
    if (s.url !== url) Object.assign(s, { url, feed: null, error: null, at: 0, loading: false });
    const every = Math.max(1, Number(ctx.options.refreshMinutes) || 10) * 60000;
    if (!s.loading && Date.now() - s.at >= (s.error && !s.feed ? 60000 : every)) {
      s.loading = true;
      s.at = Date.now();
      ctx.fetchText(url)
        .then((xml) => {
          if (s.url !== url) return;
          s.feed = parseFeed(xml);
          s.error = null;
        })
        .catch((e) => {
          if (s.url !== url) return;
          s.error = e instanceof FeedError ? `@${e.message}` : String(e.message ?? e).replace(/^Error invoking remote method '\w+': (Error: )?/, '');
        })
        .finally(() => { if (s.url === url) s.loading = false; });
    }
    if (s.feed) return JSON.stringify(s.feed);
    if (s.error) return `error:${s.error}`;
    return 'loading';
  },

  /**
   * Live on the station: it fetches the feed itself and shows one page of three headlines every 10 seconds
   * (as still images; the slide animation stays with the app).
   */
  station(g, ctx) {
    const feed = ctx.state.feed;
    const url = String(ctx.options.url ?? '').trim();
    if (!feed || !url || !feed.items.length) return null;
    const neon = ctx.options.theme !== 'Simple';
    const name = String(ctx.options.title || '') || feed.title || 'FEED';
    const keys = [];
    for (let n = 1; n <= PAGES; n++) for (let p = 0; p < n; p++) keys.push(`${p}/${n}`);
    const block = AREA_H / PER_PAGE;
    const initial = {};
    for (let i = 0; i < PER_PAGE * PAGES; i++) initial[`items.${i}`] = feed.items[i] ?? '';
    return {
      background: (g) => {
        background(g, ctx, name, -1, 0, neon);
        blocks(g, neon);
      },
      overlay: neon ? scanlines : undefined,
      sprites: [{
        x: 80, y: 0, w: 48, h: 22, by: 'page', keys,
        draw: (g, i) => { const [p, n] = keys[i].split('/').map(Number); if (n > 1) indicators(g, p, n, neon); },
      }],
      items: Array.from({ length: PER_PAGE }, (_, j) => ({
        x: 10, w: 112, lines: 3, lineHeight: 10.5,
        runs: [{ text: `{page.${j}}`, font: `bold 10px "${ctx.font}"`, color: neon ? '#e8f8ff' : '#fff', baseline: 'top', y: AREA_Y + Math.round(j * block) + 2 }],
      })),
      sources: [{
        name: 'feed', type: 'rss', url, count: PER_PAGE * PAGES,
        every: Math.max(5, Number(ctx.options.refreshMinutes) || 10) * 60, initial: { ...initial, at: Math.floor(ctx.state.at / 1000) },
      }],
      page: { list: 'feed.items', per: PER_PAGE, max: PAGES, every: 10 },
    };
  },

  drawFrame(g, ctx, state, k) {
    const neon = ctx.options.theme !== 'Simple';
    const txt = TEXT[ctx.lang] ?? TEXT.en;
    const label = String(ctx.options.title || '') || 'FEED';
    if (state === 'empty') return message(g, ctx, label, txt.empty, DIM, neon);
    if (state === 'loading') return message(g, ctx, label, txt.loading, CYAN, neon);
    if (state.startsWith('error:')) {
      const err = state.slice(6);
      return message(g, ctx, label, [err.startsWith('@') ? txt[err.slice(1)] ?? err : err], PINK, neon);
    }

    const feed = JSON.parse(state);
    const name = String(ctx.options.title || '') || feed.title || 'FEED';
    if (!feed.items.length) return message(g, ctx, name, txt.none, DIM, neon);
    const pages = Math.ceil(feed.items.length / PER_PAGE);
    const key = `${state}|${ctx.font}|${neon}`;
    if (pageCache.key !== key) {
      pageCache = { key, pages: Array.from({ length: pages }, (_, p) => renderPage(feed.items, p, ctx.font, neon)) };
    }

    const slot = Math.floor(k / STEP);
    const page = slot % pages;
    const prev = (page + pages - 1) % pages;
    const t = k % STEP;
    background(g, ctx, name, page, pages, neon);

    g.save();
    g.beginPath();
    g.rect(3, AREA_Y, 122, AREA_H);
    g.clip();
    if (pages > 1 && t < T) {
      // Transition: old page slides out to the left, new one in from the right, in slightly offset strips (glitch)
      const p = (t + 1) / (T + 1);
      const e = p < 0.5 ? 2 * p * p : 1 - (-2 * p + 2) ** 2 / 2;
      const amp = Math.sin(Math.PI * p) * (neon ? 6 : 0);
      const band = 8;
      for (let y = 0; y < AREA_H; y += band) {
        const h = Math.min(band, AREA_H - y);
        const jitter = Math.round(Math.sin(y * 12.9898 + t * 78.233) * amp);
        const xo = Math.round(-e * 128) + jitter;
        g.drawImage(pageCache.pages[prev], 0, y, 128, h, xo, AREA_Y + y, 128, h);
        g.drawImage(pageCache.pages[page], 0, y, 128, h, xo + 128, AREA_Y + y, 128, h);
      }
      if (neon) {
        // glowing seam line
        const seam = Math.round(128 - e * 128);
        g.fillStyle = CYAN;
        glow(g, CYAN, 8);
        g.fillRect(seam - 1, AREA_Y, 2, AREA_H);
        glow(g, 'transparent', 0);
      }
    } else {
      g.drawImage(pageCache.pages[page], 0, AREA_Y);
    }
    g.restore();
    if (neon) scanlines(g);
  },
};
