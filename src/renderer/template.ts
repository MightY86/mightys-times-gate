// Live widgets on the ESP32 station: a widget describes with station() what stays the same and what changes with
// the time. Everything is drawn here with the browser canvas (same fonts, antialiasing and glow as in the app) and
// packed into one .tgt file; the station only puts the pieces together (see station/src/template.cpp).

/** Text that the station fills in; numbers like {HH} {mm} or names from `lists`. */
interface StationRun {
  text: string;
  /** CSS font, e.g. 'bold 42px "Segoe UI"'. */
  font: string;
  color: string;
  /** Glow: [color, blur]. */
  glow?: [string, number];
  baseline?: CanvasTextBaseline;
  y: number;
  /** Gap before this run. */
  dx?: number;
}

interface StationTemplate {
  /** Everything that never changes (on black). */
  background?(g: CanvasRenderingContext2D): void;
  /** Drawn over everything, e.g. scanlines (on transparent). */
  overlay?(g: CanvasRenderingContext2D): void;
  /** Texts picked by the time: { weekday: { by: 'weekday', values: ['SUNDAY', …] } } → {weekday}. */
  lists?: Record<string, { by: StationBy; values: string[] }>;
  /** Lines of text, measured and aligned by the station. */
  items: { x: number; align?: 'left' | 'center' | 'right'; runs: StationRun[] }[];
  /** Image variants picked by the time, drawn on transparent at their place on the screen and cut to x/y/w/h. */
  sprites?: { x: number; y: number; w: number; h: number; by: StationBy; count: number; draw(g: CanvasRenderingContext2D, i: number): void }[];
}

type StationBy = 'weekday' | 'month' | 'ampm' | 'hour' | 'minute' | 'm5';

/** Characters a placeholder can produce (numbers); lists bring their own texts. */
const NUMBER_TOKENS: Record<string, string> = {
  HH: '0123456789', H: '0123456789', hh: '0123456789', mm: '0123456789', DD: '0123456789', D: '0123456789',
  MM: '0123456789', M: '0123456789', YYYY: '0123456789', WW: '0123456789',
};

/** Time zone with its changes for the next 400 days: [[from UTC seconds, offset in minutes], …]. */
function timeZoneTable(): [number, number][] {
  const table: [number, number][] = [];
  const hour = 3600 * 1000;
  let t = Date.now() - 24 * hour;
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
  const desc: any = { bg: add(bgr), tz: timeZoneTable(), lists: {}, fonts: [], items: [], sprites: [] };

  if (tpl.overlay) {
    const ov = canvas2d(SIZE, SIZE);
    tpl.overlay(ov);
    desc.ov = add(premultipliedBGRA(ov.getImageData(0, 0, SIZE, SIZE).data));
  }

  for (const [name, list] of Object.entries(tpl.lists ?? {})) desc.lists[name] = { by: list.by, v: list.values };

  // Fonts: one per combination of font, color, glow and baseline, with exactly the characters that can occur
  const styles = new Map<string, { run: StationRun; chars: Set<string>; index: number }>();
  for (const item of tpl.items) {
    const runs = item.runs.map((run) => {
      const key = JSON.stringify([run.font, run.color, run.glow ?? null, run.baseline ?? 'alphabetic']);
      let style = styles.get(key);
      if (!style) {
        style = { run, chars: new Set(), index: styles.size };
        styles.set(key, style);
      }
      for (const part of run.text.split(/(\{[^}]*\})/)) {
        const token = /^\{(.*)\}$/.exec(part)?.[1];
        const chars = token === undefined ? part
          : NUMBER_TOKENS[token] ?? (tpl.lists?.[token]?.values.join('') ?? '');
        for (const ch of chars) style.chars.add(ch);
      }
      return { t: run.text, f: style.index, y: run.y, dx: run.dx ?? 0 };
    });
    desc.items.push({ x: item.x, a: (item.align ?? 'left')[0], runs });
  }
  for (const { run, chars } of styles.values()) {
    const sizePx = Number(/(\d+(?:\.\d+)?)px/.exec(run.font)?.[1] ?? 20);
    const blur = run.glow?.[1] ?? 0;
    const pad = Math.ceil(sizePx + blur * 2 + 4);
    const w = Math.ceil(sizePx * 2 + pad * 2);
    const g = canvas2d(w, w);
    const entry: Record<string, number[]> = {};
    for (const ch of chars) {
      g.clearRect(0, 0, w, w);
      g.font = run.font;
      g.textAlign = 'left';
      g.textBaseline = run.baseline ?? 'alphabetic';
      g.fillStyle = run.color;
      if (run.glow) {
        g.shadowColor = run.glow[0];
        g.shadowBlur = run.glow[1];
      } else {
        g.shadowBlur = 0;
        g.shadowColor = 'transparent';
      }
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
      if (x1 < 0) {
        entry[ch] = [adv, 0, 0, 0, 0, 0]; // space
        continue;
      }
      const cw = x1 - x0 + 1;
      const chh = y1 - y0 + 1;
      const crop = premultipliedBGRA(g.getImageData(x0, y0, cw, chh).data);
      entry[ch] = [Math.round(adv * 100) / 100, x0 - ox, y0 - oy, cw, chh, add(crop)];
    }
    desc.fonts.push({ chars: entry });
  }

  for (const sp of tpl.sprites ?? []) {
    const frames: number[] = [];
    for (let i = 0; i < sp.count; i++) {
      const g = canvas2d(SIZE, SIZE);
      sp.draw(g, i);
      frames.push(add(premultipliedBGRA(g.getImageData(sp.x, sp.y, sp.w, sp.h).data)));
    }
    desc.sprites.push({ x: sp.x, y: sp.y, w: sp.w, h: sp.h, by: sp.by, f: frames });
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
