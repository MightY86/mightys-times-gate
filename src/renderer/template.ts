// Live widgets on the ESP32 station: a widget describes with station() what stays the same and what changes with
// the time or with data the station fetches itself. Everything is drawn here with the browser canvas (same fonts,
// antialiasing and glow as in the app) and packed into one .tgt file; the station only puts the pieces together
// (format: see station/src/template.cpp).

/** How a value picks a variant: by the time ('weekday', 'm5', …), by 'page', or by data ('@source.field'). */
type StationBy = 'weekday' | 'month' | 'ampm' | 'hour' | 'minute' | 'm5' | 'page' | `@${string}`;

interface StationStyle {
  color: string;
  /** Glow: [color, blur]. */
  glow?: [string, number];
}

/** Text that the station fills in: {HH} {mm} …, {source.field}, {page.N} or names from `lists`. */
interface StationRun extends StationStyle {
  text: string;
  /** CSS font, e.g. 'bold 42px "Segoe UI"'. */
  font: string;
  baseline?: CanvasTextBaseline;
  y: number;
  /** Gap before this run. */
  dx?: number;
  /** Color picked by a value, e.g. { by: '@ci.state', keys: ['success', 'failure', ''], styles: [green, red, grey] }. */
  choose?: { by: StationBy; keys: string[]; styles: StationStyle[] };
  /** Characters the text can contain, if not obvious from the placeholders (default: all common Latin ones). */
  chars?: string;
}

interface StationField {
  /** Path in the JSON answer, e.g. '0.commit.message'; several = first one that has a value. */
  path: string | string[];
  /** Only the first line. */
  line?: boolean;
  /** At most this many characters. */
  max?: number;
  /** An ISO time, shown as "5 min ago". */
  ago?: boolean;
  /** Characters the value can contain (default: all common Latin ones). */
  chars?: string;
}

interface StationSource {
  name: string;
  url: string;
  /** json: values from `fields`; rss: `items.0` … `items.N` (titles); status: `ok` ('up'/'down'), `code`, `ms`. */
  type: 'json' | 'rss' | 'status' | 'youtube';
  /** Seconds between two fetches. */
  every: number;
  count?: number;
  fields?: Record<string, StationField>;
  /**
   * Values the app has right now, used until the station has its own: { field: value }; `at` = Unix seconds of the
   * app's last fetch. (Only real changes should change them: the file is uploaded again whenever it changes.)
   */
  initial?: Record<string, string | number>;
}

interface StationTemplate {
  /** Everything that never changes (on black). */
  background?(g: CanvasRenderingContext2D): void;
  /** Drawn over everything, e.g. scanlines (on transparent). */
  overlay?(g: CanvasRenderingContext2D): void;
  /** Texts picked by a value: { weekday: { by: 'weekday', values: ['SUNDAY', …] } } → {weekday}. */
  lists?: Record<string, { by: StationBy; keys?: string[]; values: string[] }>;
  /**
   * Lines of text, measured and aligned by the station. w: cut to this width with "…";
   * lines + lineHeight: wrap the (single) run into this many lines.
   */
  items: { x: number; align?: 'left' | 'center' | 'right'; w?: number; lines?: number; lineHeight?: number; runs: StationRun[] }[];
  /** Image variants, drawn on transparent at their place on the screen and cut to x/y/w/h. */
  sprites?: { x: number; y: number; w: number; h: number; by: StationBy; keys?: string[]; count?: number; draw(g: CanvasRenderingContext2D, i: number): void }[];
  /** Data the station fetches itself. Every source also gets `at` (time of the last fetch, shown as 14:05). */
  sources?: StationSource[];
  /** "5 min ago" in the widget's language: [now, minutes, hours, days] with {n}. */
  ago?: [string, string, string, string];
  /** Paging through a list, e.g. { list: 'feed.items', per: 3, max: 3, every: 10 } → {page.0} {page.1} {page.2}. */
  page?: { list: string; per: number; max: number; every: number };
  /** Seconds between two images (default 60). */
  refresh?: number;
}

/** Characters of placeholders with numbers; data without a `chars` hint gets all common Latin characters. */
const NUMBER_TOKENS: Record<string, string> = {
  HH: '0123456789', H: '0123456789', hh: '0123456789', mm: '0123456789', DD: '0123456789', D: '0123456789',
  MM: '0123456789', M: '0123456789', YYYY: '0123456789', WW: '0123456789',
};
const ALL_CHARS = (() => {
  let s = '';
  for (let c = 32; c < 127; c++) s += String.fromCharCode(c);
  for (let c = 160; c < 256; c++) s += String.fromCharCode(c);
  return s + '–—‘’‚“”„…•€™←↑→↓✓✗·';
})();

/** Time zone with its changes for the next 400 days: [[from UTC seconds, offset in minutes], …]. */
function timeZoneTable(): [number, number][] {
  const table: [number, number][] = [];
  const hour = 3600 * 1000;
  // full hours, so the table is the same on every call (it is compared to decide what to upload)
  let t = Math.floor(Date.now() / hour) * hour - 24 * hour;
  let last = -new Date(t).getTimezoneOffset();
  table.push([0, last]);
  for (const end = t + 400 * 24 * hour; t < end; t += hour) {
    const off = -new Date(t).getTimezoneOffset();
    if (off !== last) {
      // the change happened within the last hour: find the minute
      let m = t - hour;
      while (-new Date(m).getTimezoneOffset() !== off) m += 60000;
      table.push([Math.floor(m / 1000), off]);
      last = off;
    }
  }
  return table;
}

/** Canvas pixels (RGBA, not premultiplied) → blue, green, red, alpha premultiplied. */
function premultipliedBGRA(data: Uint8ClampedArray): Uint8Array {
  const out = new Uint8Array(data.length);
  for (let i = 0; i < data.length; i += 4) {
    const a = data[i + 3];
    out[i] = Math.round((data[i + 2] * a) / 255);
    out[i + 1] = Math.round((data[i + 1] * a) / 255);
    out[i + 2] = Math.round((data[i] * a) / 255);
    out[i + 3] = a;
  }
  return out;
}

function canvas2d(w: number, h: number): CanvasRenderingContext2D {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c.getContext('2d', { willReadFrequently: true })!;
}

/** Builds the .tgt file of a widget. */
function buildStationTemplate(tpl: StationTemplate): Uint8Array {
  const blobs: Uint8Array[] = [];
  let size = 0;
  const add = (b: Uint8Array) => {
    const off = size;
    blobs.push(b);
    size += b.length;
    return off;
  };

  // Background as blue, green, red
  const bg = canvas2d(SIZE, SIZE);
  bg.fillStyle = '#000';
  bg.fillRect(0, 0, SIZE, SIZE);
  bg.save();
  tpl.background?.(bg);
  bg.restore();
  const px = bg.getImageData(0, 0, SIZE, SIZE).data;
  const bgr = new Uint8Array(SIZE * SIZE * 3);
  for (let i = 0, j = 0; i < px.length; i += 4, j += 3) {
    bgr[j] = px[i + 2];
    bgr[j + 1] = px[i + 1];
    bgr[j + 2] = px[i];
  }
  const desc: any = {
    bg: add(bgr), tz: timeZoneTable(), lists: {}, fonts: [], items: [], sprites: [], sources: [], data: {}, kinds: {},
    ago: tpl.ago ?? ['now', '{n} min', '{n} h', '{n} d'], refresh: tpl.refresh ?? 60,
  };
  if (tpl.page) desc.page = tpl.page;

  if (tpl.overlay) {
    const ov = canvas2d(SIZE, SIZE);
    tpl.overlay(ov);
    desc.ov = add(premultipliedBGRA(ov.getImageData(0, 0, SIZE, SIZE).data));
  }

  for (const [name, list] of Object.entries(tpl.lists ?? {})) desc.lists[name] = { by: list.by, keys: list.keys, v: list.values };

  // Data sources; the characters each field can produce
  const fieldChars = new Map<string, string>();
  for (const src of tpl.sources ?? []) {
    const fields: Record<string, any> = {};
    for (const [name, f] of Object.entries(src.fields ?? {})) {
      fields[name] = { p: Array.isArray(f.path) ? f.path : [f.path], line: f.line, max: f.max, k: f.ago ? 'ago' : undefined };
      if (f.ago) desc.kinds[`${src.name}.${name}`] = 'ago';
      fieldChars.set(`${src.name}.${name}`, f.ago ? desc.ago.join('') + '0123456789' : f.chars ?? ALL_CHARS);
    }
    if (src.type === 'status') {
      fieldChars.set(`${src.name}.code`, '0123456789-');
      fieldChars.set(`${src.name}.ms`, '0123456789-');
      fieldChars.set(`${src.name}.ok`, 'updown');
    }
    desc.kinds[`${src.name}.at`] = 'clock';
    fieldChars.set(`${src.name}.at`, '0123456789:');
    desc.sources.push({ name: src.name, url: src.url, type: src.type, every: src.every, count: src.count, fields });
    for (const [k, v] of Object.entries(src.initial ?? {})) desc.data[`${src.name}.${k}`] = String(v);
  }
  const tokenChars = (token: string, run: StationRun) => {
    if (NUMBER_TOKENS[token]) return NUMBER_TOKENS[token];
    if (tpl.lists?.[token]) return tpl.lists[token].values.join('');
    if (token.startsWith('page.')) return run.chars ?? ALL_CHARS;
    return run.chars ?? fieldChars.get(token) ?? ALL_CHARS;
  };

  // Fonts: one per combination of font, color, glow and baseline, with exactly the characters that can occur
  const styles = new Map<string, { font: string; style: StationStyle; baseline: CanvasTextBaseline; chars: Set<string>; index: number }>();
  const styleIndex = (run: StationRun, style: StationStyle, chars: string) => {
    const baseline = run.baseline ?? 'alphabetic';
    const key = JSON.stringify([run.font, style.color, style.glow ?? null, baseline]);
    let s = styles.get(key);
    if (!s) {
      s = { font: run.font, style, baseline, chars: new Set(), index: styles.size };
      styles.set(key, s);
    }
    for (const ch of chars) s.chars.add(ch);
    return s.index;
  };
  for (const item of tpl.items) {
    const runs = item.runs.map((run) => {
      let chars = '';
      for (const part of run.text.split(/(\{[^}]*\})/)) {
        const token = /^\{(.*)\}$/.exec(part)?.[1];
        chars += token === undefined ? part : tokenChars(token, run);
      }
      // "…" for text that is cut or wrapped
      if (item.w || item.lines) chars += '…';
      const out: any = { t: run.text, y: run.y, dx: run.dx ?? 0 };
      if (run.choose) {
        out.fs = run.choose.styles.map((s) => styleIndex(run, s, chars));
        out.by = run.choose.by;
        out.keys = run.choose.keys;
      } else {
        out.f = styleIndex(run, run, chars);
      }
      return out;
    });
    desc.items.push({ x: item.x, a: (item.align ?? 'left')[0], w: item.w, lines: item.lines, lh: item.lineHeight, runs });
  }

  // Characters: pixels cut to their visible area, plus a table sorted by code point (18 bytes per entry)
  for (const s of [...styles.values()].sort((a, b) => a.index - b.index)) {
    const sizePx = Number(/(\d+(?:\.\d+)?)px/.exec(s.font)?.[1] ?? 20);
    const blur = s.style.glow?.[1] ?? 0;
    const pad = Math.ceil(sizePx + blur * 2 + 4);
    const w = Math.ceil(sizePx * 2 + pad * 2);
    const g = canvas2d(w, w);
    const glyphs: { cp: number; adv: number; ox: number; oy: number; w: number; h: number; off: number }[] = [];
    for (const ch of s.chars) {
      g.clearRect(0, 0, w, w);
      g.font = s.font;
      g.textAlign = 'left';
      g.textBaseline = s.baseline;
      g.fillStyle = s.style.color;
      g.shadowColor = s.style.glow?.[0] ?? 'transparent';
      g.shadowBlur = s.style.glow?.[1] ?? 0;
      const ox = pad;
      const oy = Math.round(w / 2);
      g.fillText(ch, ox, oy);
      const adv = g.measureText(ch).width;
      const data = g.getImageData(0, 0, w, w).data;
      let x0 = w, y0 = w, x1 = -1, y1 = -1;
      for (let y = 0; y < w; y++) {
        for (let x = 0; x < w; x++) {
          if (data[(y * w + x) * 4 + 3]) {
            if (x < x0) x0 = x;
            if (x > x1) x1 = x;
            if (y < y0) y0 = y;
            if (y > y1) y1 = y;
          }
        }
      }
      const cp = ch.codePointAt(0)!;
      if (x1 < 0) {
        glyphs.push({ cp, adv, ox: 0, oy: 0, w: 0, h: 0, off: 0 }); // space
        continue;
      }
      const crop = premultipliedBGRA(g.getImageData(x0, y0, x1 - x0 + 1, y1 - y0 + 1).data);
      glyphs.push({ cp, adv, ox: x0 - ox, oy: y0 - oy, w: x1 - x0 + 1, h: y1 - y0 + 1, off: add(crop) });
    }
    glyphs.sort((a, b) => a.cp - b.cp);
    const tab = new Uint8Array(glyphs.length * 18);
    const v = new DataView(tab.buffer);
    glyphs.forEach((gl, i) => {
      const o = i * 18;
      v.setUint32(o, gl.cp, true);
      v.setInt16(o + 4, Math.round(gl.adv * 64), true);
      v.setInt16(o + 6, gl.ox, true);
      v.setInt16(o + 8, gl.oy, true);
      v.setUint16(o + 10, gl.w, true);
      v.setUint16(o + 12, gl.h, true);
      v.setUint32(o + 14, gl.off, true);
    });
    desc.fonts.push({ tab: add(tab), n: glyphs.length });
  }

  for (const sp of tpl.sprites ?? []) {
    const frames: number[] = [];
    const count = sp.keys?.length ?? sp.count ?? 1;
    for (let i = 0; i < count; i++) {
      const g = canvas2d(SIZE, SIZE);
      sp.draw(g, i);
      frames.push(add(premultipliedBGRA(g.getImageData(sp.x, sp.y, sp.w, sp.h).data)));
    }
    desc.sprites.push({ x: sp.x, y: sp.y, w: sp.w, h: sp.h, by: sp.by, keys: sp.keys, f: frames });
  }

  const json = new TextEncoder().encode(JSON.stringify(desc));
  const out = new Uint8Array(8 + json.length + size);
  out.set([0x54, 0x47, 0x54, 0x31]); // "TGT1"
  new DataView(out.buffer).setUint32(4, json.length, true);
  out.set(json, 8);
  let pos = 8 + json.length;
  for (const b of blobs) {
    out.set(b, pos);
    pos += b.length;
  }
  return out;
}
