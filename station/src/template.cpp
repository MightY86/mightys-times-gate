// Puts the image of a live widget together from the building blocks the app uploaded (.tgt file).
//
// File layout: "TGT1", length of the description (uint32, little-endian), description (JSON), data.
// Offsets in the description count from the start of the data. Pixels with transparency are stored
// premultiplied as blue, green, red, alpha; the background as blue, green, red.
//
// Description:
//   bg       offset of the background (128*128*3)
//   ov       offset of an overlay drawn last (128*128*4), optional
//   tz       [[from UTC seconds, offset in minutes], ...] - the time zone with its changes, worked out by the app
//   lists    { name: { by, v: [...] } } - texts picked by the time, e.g. weekday names in the app's language
//   fonts    [ { chars: { "0": [advance, x, y, width, height, offset] } } ] - characters with color and glow
//   items    [ { x, a: "l"|"c"|"r", runs: [ { t, f, y, dx } ] } ] - lines of text; t contains placeholders
//   sprites  [ { x, y, w, h, by, f: [offset, ...] } ] - image variants picked by the time
//
// Placeholders: {HH} {H} hour, {hh} hour 1-12, {mm} minute, {DD} {D} day, {MM} {M} month, {YYYY} year,
// {WW} ISO calendar week, and the names of the lists. "by": weekday, month, ampm, hour, minute, m5 (minute / 5).

#include "template.h"
#include <LittleFS.h>
#include <ArduinoJson.h>
#include <JPEGENC.h>

static const int S = TPL_SIZE;
static const int MAX_W = 256;   // widest glyph or sprite

static int localOffsetMinutes(JsonArrayConst tz, time_t utc) {
  int off = 0;
  for (JsonArrayConst e : tz) {
    if ((int64_t)e[0] <= (int64_t)utc) off = e[1];
    else break;
  }
  return off;
}

static int isoWeeksInYear(int y) {
  auto p = [](int y) { return (y + y / 4 - y / 100 + y / 400) % 7; };
  return 52 + ((p(y) == 4 || p(y - 1) == 3) ? 1 : 0);
}

static int isoWeek(const tm& t) {
  int isoWday = (t.tm_wday + 6) % 7 + 1;     // Monday = 1
  int year = t.tm_year + 1900;
  int w = (t.tm_yday + 1 - isoWday + 10) / 7;
  if (w < 1) return isoWeeksInYear(year - 1);
  if (w > isoWeeksInYear(year)) return 1;
  return w;
}

static int byValue(const char* by, const tm& t) {
  if (!strcmp(by, "weekday")) return t.tm_wday;
  if (!strcmp(by, "month")) return t.tm_mon;
  if (!strcmp(by, "ampm")) return t.tm_hour < 12 ? 0 : 1;
  if (!strcmp(by, "hour")) return t.tm_hour;
  if (!strcmp(by, "minute")) return t.tm_min;
  if (!strcmp(by, "m5")) return t.tm_min / 5;
  return 0;
}

static String two(int v) {
  return v < 10 ? "0" + String(v) : String(v);
}

static String token(const String& name, const tm& t, JsonObjectConst lists) {
  if (name == "HH") return two(t.tm_hour);
  if (name == "H") return String(t.tm_hour);
  if (name == "hh") return String(t.tm_hour % 12 ? t.tm_hour % 12 : 12);
  if (name == "mm") return two(t.tm_min);
  if (name == "DD") return two(t.tm_mday);
  if (name == "D") return String(t.tm_mday);
  if (name == "MM") return two(t.tm_mon + 1);
  if (name == "M") return String(t.tm_mon + 1);
  if (name == "YYYY") return String(t.tm_year + 1900);
  if (name == "WW") return String(isoWeek(t));
  JsonObjectConst list = lists[name];
  if (!list.isNull()) {
    JsonArrayConst v = list["v"];
    int i = byValue(list["by"] | "", t);
    if (i >= 0 && i < (int)v.size()) return v[i].as<const char*>();
  }
  return "";
}

static String expand(const char* text, const tm& t, JsonObjectConst lists) {
  String out;
  for (const char* p = text; *p; p++) {
    const char* close = *p == '{' ? strchr(p, '}') : nullptr;
    if (close) {
      out += token(String(p + 1).substring(0, close - p - 1), t, lists);
      p = close;
    } else {
      out += *p;
    }
  }
  return out;
}

/** Number of bytes of the UTF-8 character starting with this byte. */
static int utf8Len(uint8_t c) {
  return c < 0x80 ? 1 : (c >> 5) == 6 ? 2 : (c >> 4) == 14 ? 3 : (c >> 3) == 30 ? 4 : 1;
}

/** Draws premultiplied BGRA pixels from the file over the image. */
static void blend(File& f, uint32_t pos, int x, int y, int w, int h, uint8_t* bgr) {
  static uint8_t row[MAX_W * 4];
  if (w <= 0 || h <= 0 || w > MAX_W) return;
  for (int r = 0; r < h; r++) {
    int yy = y + r;
    if (yy < 0 || yy >= S) continue;
    f.seek(pos + (uint32_t)r * w * 4);
    if (f.read(row, w * 4) != (size_t)w * 4) return;
    for (int c = 0; c < w; c++) {
      int xx = x + c;
      if (xx < 0 || xx >= S) continue;
      const uint8_t* s = row + c * 4;
      uint8_t a = s[3];
      if (!a && !s[0] && !s[1] && !s[2]) continue;
      uint8_t* d = bgr + (yy * S + xx) * 3;
      int keep = 255 - a;
      for (int k = 0; k < 3; k++) {
        int v = s[k] + (d[k] * keep + 127) / 255;
        d[k] = v > 255 ? 255 : v;
      }
    }
  }
}

bool renderTemplate(const String& path, time_t utc, uint8_t* bgr, String& err) {
  File f = LittleFS.open(path, "r");
  if (!f) {
    err = "file missing";
    return false;
  }
  char magic[4];
  uint32_t jsonLen = 0;
  if (f.read((uint8_t*)magic, 4) != 4 || memcmp(magic, "TGT1", 4) || f.read((uint8_t*)&jsonLen, 4) != 4) {
    err = "not a widget file";
    return false;
  }
  JsonDocument doc;
  {
    char* json = (char*)malloc(jsonLen + 1);
    if (!json) {
      err = "out of memory";
      return false;
    }
    f.read((uint8_t*)json, jsonLen);
    json[jsonLen] = 0;
    DeserializationError e = deserializeJson(doc, json, jsonLen);
    free(json);
    if (e) {
      err = String("description: ") + e.c_str();
      return false;
    }
  }
  const uint32_t base = 8 + jsonLen;

  time_t local = utc + (time_t)localOffsetMinutes(doc["tz"], utc) * 60;
  tm t;
  gmtime_r(&local, &t);

  // Background
  f.seek(base + (uint32_t)(doc["bg"] | 0));
  if (f.read(bgr, S * S * 3) != (size_t)S * S * 3) {
    err = "background incomplete";
    return false;
  }

  // Image variants (e.g. the bar showing the progress of the hour)
  for (JsonObjectConst sp : doc["sprites"].as<JsonArrayConst>()) {
    JsonArrayConst frames = sp["f"];
    int i = byValue(sp["by"] | "", t);
    if (i < 0 || i >= (int)frames.size()) continue;
    blend(f, base + (uint32_t)frames[i], sp["x"], sp["y"], sp["w"], sp["h"], bgr);
  }

  // Lines of text: measure first, then draw character by character
  JsonObjectConst lists = doc["lists"];
  JsonArrayConst fonts = doc["fonts"];
  for (JsonObjectConst item : doc["items"].as<JsonArrayConst>()) {
    JsonArrayConst runs = item["runs"];
    String texts[8];
    int n = 0;
    float width = 0;
    for (JsonObjectConst run : runs) {
      if (n >= 8) break;
      texts[n] = expand(run["t"] | "", t, lists);
      JsonObjectConst chars = fonts[(int)(run["f"] | 0)]["chars"];
      width += run["dx"] | 0.0f;
      const String& s = texts[n++];
      for (int i = 0; i < (int)s.length();) {
        int len = utf8Len(s[i]);
        JsonArrayConst g = chars[s.substring(i, i + len)];
        if (!g.isNull()) width += g[0].as<float>();
        i += len;
      }
    }
    const char* align = item["a"] | "l";
    float pen = item["x"] | 0.0f;
    if (!strcmp(align, "c")) pen -= width / 2;
    else if (!strcmp(align, "r")) pen -= width;
    n = 0;
    for (JsonObjectConst run : runs) {
      if (n >= 8) break;
      JsonObjectConst chars = fonts[(int)(run["f"] | 0)]["chars"];
      float y = run["y"] | 0.0f;
      pen += run["dx"] | 0.0f;
      const String& s = texts[n++];
      for (int i = 0; i < (int)s.length();) {
        int len = utf8Len(s[i]);
        JsonArrayConst g = chars[s.substring(i, i + len)];
        i += len;
        if (g.isNull()) continue;
        int gx = (int)floorf(pen + g[1].as<float>() + 0.5f);
        int gy = (int)floorf(y + g[2].as<float>() + 0.5f);
        blend(f, base + (uint32_t)g[5], gx, gy, g[3], g[4], bgr);
        pen += g[0].as<float>();
      }
    }
  }

  // Overlay (e.g. scanlines over everything)
  if (!doc["ov"].isNull()) blend(f, base + (uint32_t)doc["ov"], 0, 0, S, S, bgr);
  f.close();
  return true;
}

size_t encodeJpeg(uint8_t* bgr, uint8_t* out, size_t capacity) {
  static JPEGENC jpg;
  JPEGENCODE enc;
  if (jpg.open(out, (int)capacity) != JPEGE_SUCCESS) return 0;
  if (jpg.encodeBegin(&enc, S, S, JPEGE_PIXEL_RGB888, JPEGE_SUBSAMPLE_444, JPEGE_Q_BEST) != JPEGE_SUCCESS) return 0;
  if (jpg.addFrame(&enc, bgr, S * 3) != JPEGE_SUCCESS) return 0;
  int size = jpg.close();
  return size > 0 ? (size_t)size : 0;
}
