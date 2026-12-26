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
//   fonts    [ { tab, n } ] - characters with color and glow: table of n entries of 18 bytes, sorted by code point:
//            code point (u32), advance * 64 (i16), x, y (i16), width, height (u16), offset of the pixels (u32)
//   lists    { name: { by, keys?, v: [...] } } - texts picked by the time or by data
//   items    [ { x, a: "l"|"c"|"r", w?, lines?, lh?, runs: [ { t, f | fs, by?, keys?, y, dx } ] } ]
//            lines of text; t contains placeholders. w: cut to this width with "…"; lines: wrap into this many
//            lines of height lh (one run only). fs + by + keys: font picked by data (e.g. color by CI state)
//   sprites  [ { x, y, w, h, by, keys?, f: [offset, ...] } ] - image variants
//   sources  [ { name, url, type: json|rss|status, every, count?, fields? } ] - data the station fetches itself
//   data     { "source.field": value } - the values the app saw, until the station has its own
//   kinds    { "source.field": "ago"|"clock" } - Unix seconds shown as "5 min ago" or as "14:05"
//   ago      [ "just now", "{n} min ago", "{n} h ago", "{n} d ago" ] in the app's language
//   page     { list: "source.field", per, max, every } - paging through a list ({page.0} = first entry of the page)
//   refresh  seconds between two images (default 60)
//
// Placeholders: {HH} {H} hour, {hh} hour 1-12, {mm} minute, {DD} {D} day, {MM} {M} month, {YYYY} year,
// {WW} ISO calendar week, {source.field} data, {page.N}, and the names of the lists.
// "by": weekday, month, ampm, hour, minute, m5 (minute / 5), page ("1/3"), or @source.field (data); with keys the
// position of the value in keys is used (not found = last).

#include "template.h"
#include <LittleFS.h>
#include <ArduinoJson.h>
#include <JPEGENC.h>
#include <HTTPClient.h>
#include <WiFiClientSecure.h>
#include "youtube.h"

static const int S = TPL_SIZE;
static const int MAX_W = 256;   // widest glyph or sprite

// ---- Reading the file ------------------------------------------------------------

/** Opens a .tgt file and reads its description; returns the start of the data (0 on error). */
static uint32_t openTemplate(const String& path, File& f, JsonDocument& doc, String& err) {
  f = LittleFS.open(path, "r");
  if (!f) {
    err = "file missing";
    return 0;
  }
  char magic[4];
  uint32_t jsonLen = 0;
  if (f.read((uint8_t*)magic, 4) != 4 || memcmp(magic, "TGT1", 4) || f.read((uint8_t*)&jsonLen, 4) != 4) {
    err = "not a widget file";
    return 0;
  }
  char* json = (char*)malloc(jsonLen + 1);
  if (!json) {
    err = "out of memory";
    return 0;
  }
  f.read((uint8_t*)json, jsonLen);
  json[jsonLen] = 0;
  DeserializationError e = deserializeJson(doc, json, jsonLen);
  free(json);
  if (e) {
    err = String("description: ") + e.c_str();
    return 0;
  }
  return 8 + jsonLen;
}

bool loadTemplateInfo(const String& path, TplState& st, String& err) {
  File f;
  JsonDocument doc;
  if (!openTemplate(path, f, doc, err)) return false;
  f.close();
  st = TplState();
  st.file = path;
  st.refreshS = doc["refresh"] | 60;
  for (JsonObjectConst s : doc["sources"].as<JsonArrayConst>()) {
    TplSource src;
    src.name = s["name"] | "";
    src.url = s["url"] | "";
    src.type = s["type"] | "json";
    src.everyMs = (uint32_t)(s["every"] | 600) * 1000;
    if (src.type == "youtube" && src.everyMs < 30000) src.everyMs = 30000;
    src.count = s["count"] | 9;
    serializeJson(s["fields"], src.fields);
    st.sources.push_back(src);
  }
  for (JsonPairConst kv : doc["data"].as<JsonObjectConst>()) st.data[kv.key().c_str()] = kv.value().as<String>();
  JsonObjectConst page = doc["page"];
  if (!page.isNull()) {
    st.pageList = page["list"] | "";
    st.perPage = page["per"] | 3;
    st.maxPages = page["max"] | 3;
    st.pageS = page["every"] | 10;
  }
  return true;
}

// ---- Time --------------------------------------------------------------------------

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

/** Unix seconds of "2026-12-11T07:12:33Z" (also with +01:00 / -05:00); 0 if not readable. */
static time_t parseIsoTime(const char* s) {
  int y, mo, d, h = 0, mi = 0, se = 0;
  if (!s || sscanf(s, "%d-%d-%dT%d:%d:%d", &y, &mo, &d, &h, &mi, &se) < 3) return 0;
  // days since 1970 (civil calendar)
  y -= mo <= 2;
  int era = (y >= 0 ? y : y - 399) / 400;
  int yoe = y - era * 400;
  int doy = (153 * (mo + (mo > 2 ? -3 : 9)) + 2) / 5 + d - 1;
  int doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
  long days = (long)era * 146097 + doe - 719468;
  time_t t = (time_t)days * 86400 + h * 3600 + mi * 60 + se;
  const char* z = strpbrk(s + 10, "+-Z");
  if (z && *z != 'Z') {
    int oh = 0, om = 0;
    sscanf(z + 1, "%d:%d", &oh, &om);
    t -= (*z == '+' ? 1 : -1) * (oh * 3600 + om * 60);
  }
  return t;
}

// ---- Fetching data -------------------------------------------------------------------

static void appendUtf8(String& out, uint32_t cp) {
  if (cp < 0x80) out += (char)cp;
  else if (cp < 0x800) { out += (char)(0xC0 | (cp >> 6)); out += (char)(0x80 | (cp & 0x3F)); }
  else if (cp < 0x10000) { out += (char)(0xE0 | (cp >> 12)); out += (char)(0x80 | ((cp >> 6) & 0x3F)); out += (char)(0x80 | (cp & 0x3F)); }
  else { out += (char)(0xF0 | (cp >> 18)); out += (char)(0x80 | ((cp >> 12) & 0x3F)); out += (char)(0x80 | ((cp >> 6) & 0x3F)); out += (char)(0x80 | (cp & 0x3F)); }
}

/** Replaces &amp; &lt; &#228; &#xE4; … */
static String decodeEntities(const String& s) {
  String out;
  for (int i = 0; i < (int)s.length(); i++) {
    if (s[i] != '&') {
      out += s[i];
      continue;
    }
    int semi = s.indexOf(';', i);
    if (semi < 0 || semi - i > 10) {
      out += '&';
      continue;
    }
    String name = s.substring(i + 1, semi);
    uint32_t cp = 0;
    if (name.startsWith("#x") || name.startsWith("#X")) cp = strtoul(name.c_str() + 2, nullptr, 16);
    else if (name.startsWith("#")) cp = strtoul(name.c_str() + 1, nullptr, 10);
    else if (name == "amp") cp = '&';
    else if (name == "lt") cp = '<';
    else if (name == "gt") cp = '>';
    else if (name == "quot") cp = '"';
    else if (name == "apos") cp = '\'';
    else if (name == "nbsp") cp = ' ';
    if (!cp) {
      out += '&';
      continue;
    }
    appendUtf8(out, cp);
    i = semi;
  }
  return out;
}

/** Title as shown: CDATA unwrapped, entities decoded, HTML removed, whitespace collapsed. */
static String cleanTitle(String raw) {
  String text;
  // CDATA sections are taken as they are, the rest is decoded
  for (int i = 0; i < (int)raw.length();) {
    int c = raw.indexOf("<![CDATA[", i);
    if (c < 0) {
      text += decodeEntities(raw.substring(i));
      break;
    }
    text += decodeEntities(raw.substring(i, c));
    int e = raw.indexOf("]]>", c);
    if (e < 0) e = raw.length();
    text += raw.substring(c + 9, e);
    i = e + 3;
  }
  // HTML inside the title (some feeds escape it twice)
  String plain;
  bool tag = false;
  for (char ch : text) {
    if (ch == '<') tag = true;
    else if (ch == '>' && tag) tag = false;
    else if (!tag) plain += ch;
  }
  plain = decodeEntities(plain);
  String out;
  bool space = false;
  for (char ch : plain) {
    if (ch == ' ' || ch == '\n' || ch == '\r' || ch == '\t') space = out.length() > 0;
    else {
      if (space) out += ' ';
      space = false;
      out += ch;
    }
  }
  return out;
}

/** Reads the first `count` item/entry titles from an RSS or Atom stream. */
static int readFeedTitles(Stream& in, int count, std::vector<String>& titles) {
  String tagName, capture;
  bool inTag = false, inItem = false, inTitle = false, latin1 = false;
  size_t total = 0;
  uint8_t buf[512];
  uint32_t idle = millis();
  while (total < 600000 && (int)titles.size() < count) {
    int n = in.available() ? in.readBytes(buf, min(sizeof(buf), (size_t)in.available())) : 0;
    if (n <= 0) {
      if (millis() - idle > 8000) break;
      delay(5);
      continue;
    }
    idle = millis();
    if (!total) {
      String head((const char*)buf, min(n, 200));
      head.toLowerCase();
      latin1 = head.indexOf("iso-8859-1") >= 0 || head.indexOf("windows-1252") >= 0;
    }
    total += n;
    for (int i = 0; i < n; i++) {
      char ch = (char)buf[i];
      if (inTitle) {
        if (latin1 && (uint8_t)ch >= 0x80) appendUtf8(capture, (uint8_t)ch);
        else capture += ch;
        if (capture.endsWith("</title>") || capture.length() > 1200) {
          int end = capture.lastIndexOf("</");
          titles.push_back(cleanTitle(capture.substring(0, end > 0 ? end : capture.length())));
          inTitle = false;
          capture = "";
          if ((int)titles.size() >= count) break;
        }
        continue;
      }
      if (ch == '<') {
        inTag = true;
        tagName = "";
      } else if (inTag) {
        if (ch == '>' || ch == ' ' || ch == '\n' || ch == '\t' || (ch == '/' && tagName.length())) {
          inTag = false;
          String t = tagName;
          int colon = t.indexOf(':');
          if (colon >= 0 && !t.startsWith("/")) t = t.substring(colon + 1);
          if (t == "item" || t == "entry") inItem = true;
          else if (t == "/item" || t == "/entry") inItem = false;
          else if (t == "title" && inItem) {
            // skip the rest of the opening tag (attributes)
            while (ch != '>' && i < n - 1) ch = (char)buf[++i];
            inTitle = ch == '>';
            capture = "";
          }
        } else if (tagName.length() < 24) {
          tagName += ch;
        }
      }
    }
  }
  return titles.size();
}

/** Walks "0.commit.message" through a JSON value. */
static JsonVariantConst walk(JsonVariantConst v, const String& path) {
  int start = 0;
  while (start <= (int)path.length() && !v.isNull()) {
    int dot = path.indexOf('.', start);
    String seg = path.substring(start, dot < 0 ? path.length() : dot);
    if (seg.length() && isDigit(seg[0])) v = v[seg.toInt()];
    else v = v[seg];
    if (dot < 0) break;
    start = dot + 1;
  }
  return v;
}

/** Filter for ArduinoJson so only the wanted fields are kept in memory: a tree of all paths, written as JSON. */
struct FilterNode {
  std::map<String, FilterNode> kids;   // "#" = array elements
  bool leaf = false;
  void add(const String& path) {
    int dot = path.indexOf('.');
    String seg = path.substring(0, dot < 0 ? path.length() : dot);
    if (seg.length() && isDigit(seg[0])) seg = "#";
    FilterNode& next = kids[seg];
    if (dot < 0) next.leaf = true;
    else next.add(path.substring(dot + 1));
  }
  String json() const {
    if (leaf || kids.empty()) return "true";
    if (kids.count("#")) return "[" + kids.at("#").json() + "]";
    String s = "{";
    for (auto& kv : kids) s += (s.length() > 1 ? ",\"" : "\"") + kv.first + "\":" + kv.second.json();
    return s + "}";
  }
};

bool fetchSource(TplSource& src, TplState& st, String& err) {
  src.lastMs = millis();
  WiFiClientSecure tls;
  WiFiClient plain;
  const bool youtube = src.type == "youtube";
  String url = src.url, apiKey;
  if (youtube) {
    if (!youtubeRequest(src.url, url, apiKey)) {
      err = "YouTube pairing required";
      return false;
    }
    tls.setCACert(GOOGLE_ROOTS);
  } else if (url.startsWith("https://")) tls.setInsecure(); // other public sources
  bool https = url.startsWith("https://");
  HTTPClient http;
  http.useHTTP10(true);            // no chunked transfer: the body can be read as a plain stream
  http.setFollowRedirects(youtube ? HTTPC_DISABLE_FOLLOW_REDIRECTS : HTTPC_STRICT_FOLLOW_REDIRECTS);
  http.setTimeout(10000);
  http.setConnectTimeout(8000);
  http.setUserAgent("MightYs-TimesGate-Station");
  if (!(https ? http.begin(tls, url) : http.begin(plain, url))) {
    err = "bad address";
    return false;
  }
  if (youtube) http.addHeader("X-Goog-Api-Key", apiKey);
  if (src.type == "json") http.addHeader("Accept", "application/vnd.github+json, application/json");
  uint32_t t0 = millis();
  int code = http.GET();
  uint32_t ms = millis() - t0;
  std::map<String, String> values;
  bool ok = true;
  if (src.type == "status") {
    bool up = code >= 200 && code < 400;
    values["ok"] = up ? "up" : "down";
    values["code"] = code > 0 ? String(code) : String("-");
    values["ms"] = code > 0 ? String(ms) : String("-");
  } else if (code != 200) {
    err = code > 0 ? "HTTP " + String(code) : String(http.errorToString(code).c_str());
    ok = false;
  } else if (src.type == "rss") {
    std::vector<String> titles;
    readFeedTitles(http.getStream(), src.count, titles);
    for (int i = 0; i < src.count; i++) values["items." + String(i)] = i < (int)titles.size() ? titles[i] : String("");
    if (titles.empty()) {
      err = "no entries";
      ok = false;
    }
  } else {
    JsonDocument spec, filter, doc;
    deserializeJson(spec, src.fields);
    FilterNode tree;
    for (JsonPairConst kv : spec.as<JsonObjectConst>())
      for (JsonVariantConst p : kv.value()["p"].as<JsonArrayConst>()) tree.add(p.as<String>());
    deserializeJson(filter, tree.json());
    DeserializationError e = deserializeJson(doc, http.getStream(), DeserializationOption::Filter(filter));
    if (e) {
      err = String("JSON: ") + e.c_str();
      ok = false;
    } else {
      for (JsonPairConst kv : spec.as<JsonObjectConst>()) {
        JsonObjectConst fs = kv.value();
        String v;
        for (JsonVariantConst p : fs["p"].as<JsonArrayConst>()) {
          JsonVariantConst x = walk(doc.as<JsonVariantConst>(), p.as<String>());
          if (!x.isNull() && x.as<String>().length()) {
            v = x.as<String>();
            break;
          }
        }
        if (fs["line"] | false) {
          int nl = v.indexOf('\n');
          if (nl >= 0) v = v.substring(0, nl);
        }
        int max = fs["max"] | 0;
        if (max > 0 && (int)v.length() > max) v = v.substring(0, max);
        if (String(fs["k"] | "") == "ago") v = String((uint32_t)parseIsoTime(v.c_str()));
        values[kv.key().c_str()] = v;
      }
    }
  }
  http.end();
  if (youtube && ok && !values["subs"].length()) {
    err = "Subscriber count unavailable";
    return false;
  }
  if (!ok) return false;
  values["at"] = String((uint32_t)time(nullptr));
  src.fetched = true;
  bool changed = false;
  for (auto& kv : values) {
    String key = src.name + "." + kv.first;
    if (kv.first != "at" && st.data[key] != kv.second) changed = true;
    st.data[key] = kv.second;
  }
  if (changed) st.version++;
  return changed;
}

void templatePage(const TplState& st, time_t utc, int& page, int& pages) {
  pages = 1;
  page = 0;
  if (!st.perPage || !st.pageList.length()) return;
  int filled = 0;
  for (int i = 0; i < st.perPage * st.maxPages; i++) {
    auto it = st.data.find(st.pageList + "." + String(i));
    if (it != st.data.end() && it->second.length()) filled = i + 1;
  }
  pages = max(1, min(st.maxPages, (filled + st.perPage - 1) / st.perPage));
  page = (int)((utc / max<uint32_t>(1, st.pageS)) % pages);
}

// ---- Rendering ---------------------------------------------------------------------

struct Glyph {
  uint32_t cp;
  int16_t adv64, ox, oy;
  uint16_t w, h;
  uint32_t off;
} __attribute__((packed));

struct Font {
  std::vector<Glyph> glyphs;
  const Glyph* find(uint32_t cp) const {
    int lo = 0, hi = (int)glyphs.size() - 1;
    while (lo <= hi) {
      int mid = (lo + hi) / 2;
      if (glyphs[mid].cp == cp) return &glyphs[mid];
      if (glyphs[mid].cp < cp) lo = mid + 1;
      else hi = mid - 1;
    }
    return nullptr;
  }
};

struct Ctx {
  const tm& t;
  time_t utc;
  long offset;   // seconds local time is ahead of UTC
  const TplState& st;
  JsonObjectConst lists, kinds;
  JsonArrayConst ago;
  int page, pages;
};

static String two(int v) {
  return v < 10 ? "0" + String(v) : String(v);
}

static String dataValue(const Ctx& c, const String& key) {
  auto it = c.st.data.find(key);
  return it == c.st.data.end() ? String("") : it->second;
}

/** Value used by "by": time, page or data. */
static String byText(const Ctx& c, const char* by) {
  const tm& t = c.t;
  if (by[0] == '@') return dataValue(c, by + 1);
  if (!strcmp(by, "weekday")) return String(t.tm_wday);
  if (!strcmp(by, "month")) return String(t.tm_mon);
  if (!strcmp(by, "ampm")) return String(t.tm_hour < 12 ? 0 : 1);
  if (!strcmp(by, "hour")) return String(t.tm_hour);
  if (!strcmp(by, "minute")) return String(t.tm_min);
  if (!strcmp(by, "m5")) return String(t.tm_min / 5);
  if (!strcmp(by, "page")) return String(c.page) + "/" + String(c.pages);
  return "0";
}

static int pick(const Ctx& c, const char* by, JsonArrayConst keys) {
  String v = byText(c, by);
  if (keys.isNull()) return v.toInt();
  int i = 0;
  for (JsonVariantConst k : keys) {
    if (v == k.as<String>()) return i;
    i++;
  }
  return (int)keys.size() - 1;
}

static String formatData(const Ctx& c, const String& key) {
  String v = dataValue(c, key);
  const char* kind = c.kinds[key] | "";
  if (!v.length() || !*kind) return v;
  time_t when = (time_t)strtoul(v.c_str(), nullptr, 10);
  if (!when) return "";
  if (!strcmp(kind, "clock")) {
    // with the current offset (close enough for "last checked")
    time_t shifted = when + c.offset;
    tm lt;
    gmtime_r(&shifted, &lt);
    return two(lt.tm_hour) + ":" + two(lt.tm_min);
  }
  long s = (long)(c.utc - when);
  if (s < 0) s = 0;
  int idx = s < 60 ? 0 : s < 3600 ? 1 : s < 86400 ? 2 : 3;
  long n = idx == 1 ? s / 60 : idx == 2 ? s / 3600 : s / 86400;
  String f = c.ago[idx] | "";
  f.replace("{n}", String(n));
  return f;
}

static String token(const Ctx& c, const String& name) {
  const tm& t = c.t;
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
  if (name.startsWith("page.")) {
    int i = c.page * c.st.perPage + name.substring(5).toInt();
    return dataValue(c, c.st.pageList + "." + String(i));
  }
  JsonObjectConst list = c.lists[name];
  if (!list.isNull()) {
    JsonArrayConst v = list["v"];
    int i = pick(c, list["by"] | "", list["keys"]);
    if (i >= 0 && i < (int)v.size()) return v[i].as<const char*>();
    return "";
  }
  if (name.indexOf('.') > 0) return formatData(c, name);
  return "";
}

static String expand(const Ctx& c, const char* text) {
  String out;
  for (const char* p = text; *p; p++) {
    const char* close = *p == '{' ? strchr(p, '}') : nullptr;
    if (close) {
      out += token(c, String(p + 1).substring(0, close - p - 1));
      p = close;
    } else {
      out += *p;
    }
  }
  return out;
}

/** Next code point of a UTF-8 string. */
static uint32_t nextCp(const String& s, int& i) {
  uint8_t c = s[i++];
  if (c < 0x80) return c;
  int extra = (c >> 5) == 6 ? 1 : (c >> 4) == 14 ? 2 : (c >> 3) == 30 ? 3 : 0;
  uint32_t cp = c & (0x3F >> extra);
  while (extra-- > 0 && i < (int)s.length()) cp = (cp << 6) | (s[i++] & 0x3F);
  return cp;
}

static float textWidth(const Font& f, const String& s) {
  float w = 0;
  for (int i = 0; i < (int)s.length();) {
    const Glyph* g = f.find(nextCp(s, i));
    if (g) w += g->adv64 / 64.0f;
  }
  return w;
}

/** Shortens text with "…" until it fits. */
static String cut(const Font& f, String s, float width) {
  if (textWidth(f, s) <= width) return s;
  float ell = textWidth(f, "\xE2\x80\xA6");
  while (s.length()) {
    int i = s.length() - 1;
    while (i > 0 && ((uint8_t)s[i] & 0xC0) == 0x80) i--;   // whole UTF-8 characters
    s = s.substring(0, i);
    s.trim();
    if (textWidth(f, s) + ell <= width) break;
  }
  return s + "\xE2\x80\xA6";
}

/** Wraps text into at most maxLines lines of width; the last one ends with "…" if text is left over. */
static std::vector<String> wrapText(const Font& f, const String& text, float width, int maxLines) {
  std::vector<String> lines;
  String line, rest = text;
  while (rest.length() && (int)lines.size() < maxLines) {
    int sp = rest.indexOf(' ');
    String word = sp < 0 ? rest : rest.substring(0, sp);
    rest = sp < 0 ? String("") : rest.substring(sp + 1);
    String test = line.length() ? line + " " + word : word;
    if (textWidth(f, test) <= width || !line.length()) {
      line = test;
      // a single word wider than the line is cut
      if (textWidth(f, line) > width) {
        lines.push_back(cut(f, line, width));
        line = "";
      }
    } else {
      lines.push_back(line);
      line = word;
    }
  }
  if (line.length() && (int)lines.size() < maxLines) lines.push_back(line);
  if (rest.length() && lines.size()) lines.back() = cut(f, lines.back() + " " + rest, width);
  return lines;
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

static void drawText(File& f, uint32_t base, const Font& font, const String& s, float& pen, float y, uint8_t* bgr) {
  for (int i = 0; i < (int)s.length();) {
    const Glyph* g = font.find(nextCp(s, i));
    if (!g) continue;
    if (g->w) {
      int gx = (int)floorf(pen + g->ox + 0.5f);
      int gy = (int)floorf(y + g->oy + 0.5f);
      blend(f, base + g->off, gx, gy, g->w, g->h, bgr);
    }
    pen += g->adv64 / 64.0f;
  }
}

bool renderTemplate(const String& path, time_t utc, const TplState& st, uint8_t* bgr, String& err) {
  File f;
  JsonDocument doc;
  uint32_t base = openTemplate(path, f, doc, err);
  if (!base) return false;

  time_t local = utc + (time_t)localOffsetMinutes(doc["tz"], utc) * 60;
  tm t;
  gmtime_r(&local, &t);
  Ctx c{t, utc, (long)(local - utc), st, doc["lists"], doc["kinds"], doc["ago"], 0, 1};
  templatePage(st, utc, c.page, c.pages);

  // Fonts: the tables of all fonts (a few KB)
  std::vector<Font> fonts;
  for (JsonObjectConst fo : doc["fonts"].as<JsonArrayConst>()) {
    Font font;
    uint32_t n = fo["n"] | 0;
    font.glyphs.resize(n);
    f.seek(base + (uint32_t)(fo["tab"] | 0));
    f.read((uint8_t*)font.glyphs.data(), n * sizeof(Glyph));
    fonts.push_back(std::move(font));
  }

  // Background
  f.seek(base + (uint32_t)(doc["bg"] | 0));
  if (f.read(bgr, S * S * 3) != (size_t)S * S * 3) {
    err = "background incomplete";
    return false;
  }

  // Image variants (e.g. the bar showing the progress of the hour)
  for (JsonObjectConst sp : doc["sprites"].as<JsonArrayConst>()) {
    JsonArrayConst frames = sp["f"];
    int i = pick(c, sp["by"] | "", sp["keys"]);
    if (i < 0 || i >= (int)frames.size()) continue;
    blend(f, base + (uint32_t)frames[i], sp["x"], sp["y"], sp["w"], sp["h"], bgr);
  }

  // Lines of text: measure first, then draw character by character
  for (JsonObjectConst item : doc["items"].as<JsonArrayConst>()) {
    JsonArrayConst runs = item["runs"];
    const int MAX_RUNS = 8;
    String texts[MAX_RUNS];
    const Font* runFont[MAX_RUNS];
    int n = 0;
    float width = 0;
    for (JsonObjectConst run : runs) {
      if (n >= MAX_RUNS) break;
      int fi = run["f"] | 0;
      if (!run["fs"].isNull()) fi = run["fs"][pick(c, run["by"] | "", run["keys"])] | 0;
      if (fi < 0 || fi >= (int)fonts.size()) fi = 0;
      runFont[n] = &fonts[fi];
      texts[n] = expand(c, run["t"] | "");
      width += (run["dx"] | 0.0f) + textWidth(*runFont[n], texts[n]);
      n++;
    }
    if (!n || fonts.empty()) continue;
    float maxW = item["w"] | 0.0f;
    int lines = item["lines"] | 0;
    float x = item["x"] | 0.0f;
    const char* align = item["a"] | "l";
    auto startX = [&](float w) { return !strcmp(align, "c") ? x - w / 2 : !strcmp(align, "r") ? x - w : x; };

    if (lines > 0) {
      // Wrapped block (one run)
      float lh = item["lh"] | 12.0f;
      float y = runs[0]["y"] | 0.0f;
      for (const String& line : wrapText(*runFont[0], texts[0], maxW > 0 ? maxW : S, lines)) {
        float pen = startX(textWidth(*runFont[0], line));
        drawText(f, base, *runFont[0], line, pen, y, bgr);
        y += lh;
      }
      continue;
    }
    if (maxW > 0 && width > maxW && n == 1) {
      texts[0] = cut(*runFont[0], texts[0], maxW);
      width = textWidth(*runFont[0], texts[0]);
    }
    float pen = startX(width);
    int k = 0;
    for (JsonObjectConst run : runs) {
      if (k >= n) break;
      pen += run["dx"] | 0.0f;
      drawText(f, base, *runFont[k], texts[k], pen, run["y"] | 0.0f, bgr);
      k++;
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
