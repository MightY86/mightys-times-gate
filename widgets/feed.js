// Feedreader: die neuesten 9 Überschriften eines Atom- oder RSS-Feeds (RSS 0.91/0.92/1.0/2.0, Atom 1.0),
// je drei pro Seite. Der Seitenwechsel steckt als Animation im GIF – das Gerät blättert selbst, gesendet
// wird nur, wenn sich die Überschriften ändern.
const CYAN = '#00f0ff';
const PINK = '#ff2a6d';
const YELLOW = '#fcee0a';
const DIM = '#5a6b7a';

const PER_PAGE = 3;
const PAGES = 3;
// Die Times Gate spielt alle Bilder eines GIFs im selben Takt ab (eigene Dauern je Bild ignoriert sie),
// die Standzeit entsteht deshalb über die Anzahl gleicher Bilder.
const DELAY = 100;      // ms je Bild
const T = 5;            // Bilder je Übergang → 0,5 s
const HOLD = 95;        // Standbilder je Seite → mit Übergang 10 s pro Seite
const STEP = T + HOLD;

// ---------- Feed lesen ----------

function clean(text) {
  // Manche Feeds packen HTML (oder Entities) in den Titel
  const doc = new DOMParser().parseFromString(String(text ?? ''), 'text/html');
  return (doc.body.textContent ?? '').replace(/\s+/g, ' ').trim();
}

function child(el, ...names) {
  for (const c of el.children) if (names.includes(c.localName)) return c;
  return null;
}

function parseFeed(xml) {
  const doc = new DOMParser().parseFromString(xml, 'application/xml');
  if (doc.getElementsByTagName('parsererror').length) throw new Error('kein gültiger Feed (XML-Fehler)');
  const root = doc.documentElement;
  if (root.localName === 'opml') throw new Error('OPML ist nur eine Feed-Liste – bitte die ATOM- oder RSS-Adresse angeben');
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
  if (!items.length && !nodes.length) throw new Error('keine Einträge (item/entry) gefunden');
  // Neueste zuerst – nach Datum, wenn alle eins haben, sonst in Feed-Reihenfolge
  if (items.every((x) => x.time != null)) items.sort((a, b) => b.time - a.time || a.i - b.i);
  return { title, items: items.slice(0, PER_PAGE * PAGES).map((x) => x.title) };
}

// ---------- Zeichnen ----------

function glow(g, color, blur) {
  g.shadowColor = color;
  g.shadowBlur = blur;
}

/** Bricht Text auf maxWidth um, höchstens maxLines Zeilen, sonst mit "…" gekürzt. */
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

const AREA_Y = 23;   // Inhaltsbereich (animiert) von y=23 bis y=121
const AREA_H = 98;

/** Eine Seite (drei Überschriften) auf eine eigene Fläche zeichnen. */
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
    // Nummer als senkrechtes Etikett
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

  // Kopfzeile: Etikett mit Feedname, rechts die Seitenanzeige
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
  for (let p = 0; p < pages; p++) {
    const on = p === page;
    g.fillStyle = on ? (neon ? CYAN : '#fff') : (neon ? '#16303a' : '#33353d');
    if (neon && on) glow(g, CYAN, 6);
    g.fillRect(122 - (pages - p) * 8, 10, 6, 4);
    glow(g, 'transparent', 0);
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

// Seiten werden je Zustand nur einmal gerendert und für alle Bilder wiederverwendet
let pageCache = { key: '', pages: [] };

export default {
  name: 'Feedreader',
  interval: 1000,
  sendGap: 5000,
  frames: PAGES * STEP,
  delay: DELAY,
  options: { url: '', titel: '', minuten: 10, theme: 'Cyberpunk' },
  choices: { theme: ['Simple', 'Cyberpunk'] },

  /** Holt den Feed im Hintergrund; der Zustand sind die aktuellen Überschriften – nur bei neuen wird gesendet. */
  state(ctx) {
    const s = ctx.state;
    const url = String(ctx.options.url ?? '').trim();
    if (!url) return 'leer';
    if (s.url !== url) Object.assign(s, { url, feed: null, error: null, at: 0, loading: false });
    const every = Math.max(1, Number(ctx.options.minuten) || 10) * 60000;
    if (!s.loading && Date.now() - s.at >= (s.error && !s.feed ? 60000 : every)) {
      s.loading = true;
      s.at = Date.now();
      ctx.fetchText(url)
        .then((xml) => {
          if (s.url !== url) return;
          s.feed = parseFeed(xml);
          s.error = null;
        })
        .catch((e) => { if (s.url === url) s.error = String(e.message ?? e).replace(/^Error invoking remote method '\w+': (Error: )?/, ''); })
        .finally(() => { if (s.url === url) s.loading = false; });
    }
    if (s.feed) return JSON.stringify(s.feed);
    if (s.error) return `fehler:${s.error}`;
    return 'laden';
  },

  drawFrame(g, ctx, state, k) {
    const neon = ctx.options.theme !== 'Simple';
    const label = String(ctx.options.titel || '') || 'FEED';
    if (state === 'leer') return message(g, ctx, label, ['Feed-Adresse unter', '„url“ eintragen'], DIM, neon);
    if (state === 'laden') return message(g, ctx, label, ['Lade Feed …'], CYAN, neon);
    if (state.startsWith('fehler:')) return message(g, ctx, label, [state.slice(7)], PINK, neon);

    const feed = JSON.parse(state);
    const name = String(ctx.options.titel || '') || feed.title || 'FEED';
    if (!feed.items.length) return message(g, ctx, name, ['Keine Einträge'], DIM, neon);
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
      // Übergang: alte Seite gleitet nach links, neue von rechts herein, in Streifen leicht versetzt (Glitch)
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
        // leuchtende Nahtlinie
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
