// MightY's Times Gate station
//
// Keeps the five screens of a Divoom Times Gate 2 supplied while the PC is off.
// Images (JPEG 128x128) and animations (GIF) are stored in the board's flash.
//
//   JPEG -> sent to the Times Gate directly as Draw/SendHttpGif
//   GIF  -> the Times Gate downloads the file from this board itself (Device/PlayGif)
//
// Two modes:
//   PC mode   - the PC app is running and talks to the Times Gate itself. It reports to the station
//               regularly (/hello); the station sends nothing to the Times Gate meanwhile.
//   idle mode - no word from the PC for the time given with /hello (60 s by default), or the app
//               signed off (/bye): the station supplies the screens that have content assigned.
//
// HTTP (port 80):
//   GET  /                 control page
//   GET  /status           state as JSON
//   GET  /hello?ttl=60&gate=a.b.c.d&pic=n   heartbeat of the PC app: PC mode for the next ttl seconds.
//                          gate = address of the Times Gate, pic = the app's last image number (both optional).
//                          Answer: {"mode","was","busy"} -
//                          as long as busy is true, the station is still finishing a command.
//   GET  /bye              the PC app quits: idle mode right away
//   GET  /gate?ip=a.b.c.d  set the address of the Times Gate
//   GET  /scan             search the network for the Times Gate
//   GET  /assign?lcd=0..4&f=file   assign a file to a screen (empty f = leave the screen alone)
//   GET  /resend           supply all screens again
//   GET  /brightness?v=0..100
//   POST /upload           upload a file (field "file", .jpg, .gif or .tgt = live widget from the app)
//   POST /upload?lcd=0..4  upload and assign to this screen right away; the file that was assigned
//                          before is deleted
//   GET  /delete?f=file
//   GET  /m/<file>         serve a file (fetched by the Times Gate)
//   GET  /render?f=<file>  the current image of a live widget (.tgt) as JPEG
//
// Buttons (LilyGO T-Display): right (GPIO35) = supply all screens again (idle mode)
//                             left  (GPIO0)  = cycle brightness, hold 3 s = forget the WiFi settings
// Boards without a display:   BOOT  (GPIO0)  = supply all screens again, hold 3 s = forget the WiFi settings
//
// USB (115200 baud, one command per line; used by the app's installer):
//   ?                                  -> TGS {"fw","board","wifi","ssid","ip"}
//   SCAN                               -> TGS-NETS ["name", ...]   WiFi networks in reach
//   WIFI {"ssid":"..","pass":".."}     -> TGS-WIFI {"ok","ip"}      connect and keep the settings

#include <Arduino.h>
#include <WiFi.h>
#include <WebServer.h>
#include <WiFiManager.h>
#include <ESPmDNS.h>
#include <Preferences.h>
#include <LittleFS.h>
#ifdef HAS_DISPLAY
#include <TFT_eSPI.h>
#endif
#include <ArduinoJson.h>
#include <time.h>
#include "mbedtls/base64.h"
#include "template.h"

static const char* AP_NAME = "TimesGate-Setup";
static const char* HOST_NAME = "timesgate";
static const int LCD_COUNT = 5;
#ifndef STATION_BOARD
#define STATION_BOARD "esp32"
#endif
#ifndef STATION_FW
#define STATION_FW "dev"
#endif
#ifdef HAS_DISPLAY
static const int BTN_A = 35;            // right, has a resistor on the board
#endif
static const int BTN_B = 0;             // left (BOOT)
static const uint32_t GAP_MS = 500;     // pause between two commands to the Times Gate
static const size_t MAX_JPEG = 48 * 1024;

#ifdef HAS_DISPLAY
TFT_eSPI tft;
#endif
WebServer server(80);
Preferences prefs;

static String gateIp;
static bool gateOk = false;
static int brightness = 80;
static String slotFile[LCD_COUNT];
static String slotMsg[LCD_COUNT];
static bool pendSlot[LCD_COUNT];
static bool pendBright = false, pendScan = false, pendPing = true;
static bool working = false;
static String scanMsg;
static uint32_t lastCmdMs = 0, lastPingMs = 0;
static uint32_t picId = 0;
static bool dirty = true;
static File uploadFile;
static String uploadName, uploadErr;
// Uploads are collected and written to flash in large pieces: many small writes make LittleFS very slow
static const size_t UPLOAD_BUF = 16 * 1024;
static uint8_t* uploadBuf = nullptr;
static size_t uploadLen = 0;

// PC mode: the app reported within the last pcTtl milliseconds
static bool pcMode = false;
static uint32_t pcSeenMs = 0, pcTtlMs = 60000;

static void resendAll() {
  for (int s = 0; s < LCD_COUNT; s++) pendSlot[s] = slotFile[s].length() > 0;
}

// ---- Display -------------------------------------------------------------------
static void drawStatus() {
  dirty = false;
#ifdef HAS_DISPLAY
  tft.fillScreen(TFT_BLACK);
  tft.setTextDatum(TL_DATUM);
  tft.setTextColor(TFT_CYAN, TFT_BLACK);
  tft.drawString("Times Gate Station", 4, 2, 2);
  tft.setTextColor(pcMode ? TFT_GREEN : TFT_YELLOW, TFT_BLACK);
  tft.setTextDatum(TR_DATUM);
  tft.drawString(pcMode ? "PC" : "IDLE", 236, 2, 2);
  tft.setTextDatum(TL_DATUM);
  tft.setTextColor(TFT_LIGHTGREY, TFT_BLACK);
  tft.drawString("Me:   " + WiFi.localIP().toString(), 4, 22, 2);
  tft.setTextColor(gateOk ? TFT_GREEN : TFT_ORANGE, TFT_BLACK);
  String g = gateIp.length() ? gateIp + (gateOk ? "  ok" : "  ?") : String("not set");
  tft.drawString("Gate: " + g, 4, 40, 2);
  // Five boxes for the screens
  for (int i = 0; i < LCD_COUNT; i++) {
    int x = 4 + i * 47, y = 62;
    bool used = slotFile[i].length() > 0;
    bool ok = slotMsg[i] == "ok";
    uint16_t col = !used ? TFT_DARKGREY : ok ? TFT_GREEN : pendSlot[i] ? TFT_YELLOW : TFT_RED;
    tft.drawRect(x, y, 43, 43, col);
    tft.setTextColor(col, TFT_BLACK);
    tft.setTextDatum(MC_DATUM);
    tft.drawString(String(i + 1), x + 21, y + 14, 4);
    tft.setTextDatum(TC_DATUM);
    tft.drawString(used ? slotFile[i].substring(0, 6) : String("-"), x + 21, y + 30, 1);
    tft.setTextDatum(TL_DATUM);
  }
  tft.setTextColor(TFT_LIGHTGREY, TFT_BLACK);
  size_t freeKb = (LittleFS.totalBytes() - LittleFS.usedBytes()) / 1024;
  String line = working ? String("sending ...") : scanMsg.length() ? scanMsg : "free " + String(freeKb) + " KB  bright " + String(brightness);
  tft.drawString(line, 4, 114, 2);
#endif
}

static void showMessage(const String& a, const String& b = "", const String& c = "") {
  Serial.println(a + " " + b + " " + c);
#ifdef HAS_DISPLAY
  tft.fillScreen(TFT_BLACK);
  tft.setTextDatum(TL_DATUM);
  tft.setTextColor(TFT_CYAN, TFT_BLACK);
  tft.drawString(a, 4, 10, 4);
  tft.setTextColor(TFT_WHITE, TFT_BLACK);
  tft.drawString(b, 4, 50, 2);
  tft.drawString(c, 4, 72, 2);
#endif
}

// ---- Commands over USB (installer in the app) -------------------------------------
static String jsonText(const String& s) {
  JsonDocument d;
  d.set(s);
  String out;
  serializeJson(d, out);
  return out;
}

static bool wifiUp() { return WiFi.status() == WL_CONNECTED; }

static void serialInfo() {
  Serial.println("TGS {\"fw\":" + jsonText(STATION_FW) + ",\"board\":" + jsonText(STATION_BOARD) + ",\"wifi\":" +
                 (wifiUp() ? "true" : "false") + ",\"ssid\":" + jsonText(wifiUp() ? WiFi.SSID() : String("")) +
                 ",\"ip\":\"" + (wifiUp() ? WiFi.localIP().toString() : String("")) + "\"}");
}

static WiFiManager* portal = nullptr;   // the setup hotspot, while it is open

static void serialCommand(String line) {
  line.trim();
  if (line == "?") {
    serialInfo();
  } else if (line == "SCAN") {
    int n = WiFi.scanNetworks();
    JsonDocument d;
    JsonArray a = d.to<JsonArray>();
    for (int i = 0; i < n; i++) {
      String s = WiFi.SSID(i);
      bool known = false;
      for (JsonVariant v : a) known |= v.as<String>() == s;
      if (s.length() && !known) a.add(s);
    }
    WiFi.scanDelete();
    String out;
    serializeJson(d, out);
    Serial.println("TGS-NETS " + out);
  } else if (line.startsWith("WIFI ")) {
    JsonDocument d;
    if (deserializeJson(d, line.substring(5)) || !d["ssid"].is<const char*>()) {
      Serial.println("TGS-WIFI {\"ok\":false,\"ip\":\"\"}");
      return;
    }
    showMessage("WiFi", "connecting ...");
    if (portal) portal->stopConfigPortal();
    WiFi.disconnect(false, false);
    WiFi.mode(WIFI_STA);
    WiFi.persistent(true);   // keep the settings for the next start
    WiFi.begin(d["ssid"].as<const char*>(), d["pass"] | "");
    uint32_t t = millis();
    while (!wifiUp() && millis() - t < 20000) delay(200);
    Serial.println("TGS-WIFI {\"ok\":" + String(wifiUp() ? "true" : "false") + ",\"ip\":\"" +
                   (wifiUp() ? WiFi.localIP().toString() : String("")) + "\"}");
  }
}

static void handleSerial() {
  static String buf;
  while (Serial.available()) {
    char ch = (char)Serial.read();
    if (ch == '\n' || ch == '\r') {
      if (buf.length()) serialCommand(buf);
      buf = "";
    } else if (buf.length() < 600) {
      buf += ch;
    }
  }
}

// ---- Connection to the Times Gate ------------------------------------------------
// While waiting for the answer the board keeps serving its own web server: with Device/PlayGif
// the Times Gate downloads the file in exactly this time.
static bool gatePost(const String& ip, const String& body, uint32_t timeoutMs, String& err) {
  while (millis() - lastCmdMs < GAP_MS) {
    server.handleClient();
    delay(5);
  }
  WiFiClient c;
  bool ok = false;
  err = "no answer";
  if (!c.connect(ip.c_str(), 9000, 3000)) {
    err = "not reachable";
    lastCmdMs = millis();
    return false;
  }
  c.printf("POST /divoom_api HTTP/1.1\r\nHost: %s:9000\r\nContent-Type: application/json\r\n"
           "Content-Length: %u\r\nConnection: close\r\n\r\n", ip.c_str(), (unsigned)body.length());
  size_t off = 0;
  while (off < body.length()) {
    size_t n = min((size_t)1024, body.length() - off);
    size_t w = c.write((const uint8_t*)body.c_str() + off, n);
    if (!w) break;
    off += w;
  }
  String resp;
  uint32_t t0 = millis();
  while (millis() - t0 < timeoutMs) {
    while (c.available() && resp.length() < 2048) resp += (char)c.read();
    int p = resp.indexOf("\"ReturnCode\"");
    int q = p >= 0 ? resp.indexOf(':', p) : -1;
    if (q >= 0) {
      int e = q + 1;
      while (e < (int)resp.length() && (resp[e] == ' ' || resp[e] == '-' || isDigit(resp[e]))) e++;
      if (e < (int)resp.length()) {   // the number has arrived completely
        int code = resp.substring(q + 1, e).toInt();
        ok = code == 0;
        err = ok ? "ok" : "code " + String(code);
        break;
      }
    }
    if (!c.connected() && !c.available()) break;
    server.handleClient();
    delay(2);
  }
  c.stop();
  lastCmdMs = millis();
  return ok;
}

static String lcdArray(int lcd) {
  String s = "[";
  for (int i = 0; i < LCD_COUNT; i++) s += String(i == lcd ? "1" : "0") + (i < LCD_COUNT - 1 ? "," : "]");
  return s;
}

static bool timeKnown() {
  return time(nullptr) > 1700000000;
}

static uint32_t nextPicId() {
  // The number must always increase. With the time from the internet it matches the PC app (which counts from
  // the time as well); without it the last number is kept across restarts.
  time_t now = time(nullptr);
  uint32_t id = picId + 1;
  if (timeKnown() && (uint32_t)now > id) id = (uint32_t)now;
  picId = id;
  if (!timeKnown()) prefs.putUInt("pic", picId);
  return id;
}

// Image of the live widgets (128*128, blue/green/red), created on first use
static uint8_t* frame = nullptr;
// Sources, fetched data and paging of the live widget on each screen
static TplState tpl[LCD_COUNT];
static uint32_t tplKey[LCD_COUNT];

/** Makes sure tpl[lcd] belongs to the screen's current .tgt file. */
static bool ensureTpl(int lcd) {
  if (!slotFile[lcd].endsWith(".tgt")) return false;
  String path = "/m/" + slotFile[lcd];
  if (tpl[lcd].file == path) return true;
  String err;
  if (!loadTemplateInfo(path, tpl[lcd], err)) {
    tpl[lcd] = TplState();
    slotMsg[lcd] = err;
    return false;
  }
  tplKey[lcd] = 0;
  Serial.printf("Screen %d: live widget %s, %u sources\n", lcd + 1, slotFile[lcd].c_str(), (unsigned)tpl[lcd].sources.size());
  return true;
}

/** Renders a live widget (.tgt) and encodes it as JPEG; the caller frees the result. */
static uint8_t* renderJpeg(const String& name, const TplState& st, size_t& size, String& err) {
  size = 0;
  if (!timeKnown()) {
    err = "no time yet";
    return nullptr;
  }
  if (!frame) frame = (uint8_t*)malloc(TPL_SIZE * TPL_SIZE * 3);
  uint8_t* out = frame ? (uint8_t*)malloc(MAX_JPEG) : nullptr;
  if (!out) {
    err = "out of memory";
    return nullptr;
  }
  if (!renderTemplate("/m/" + name, time(nullptr), st, frame, err)) {
    free(out);
    return nullptr;
  }
  size = encodeJpeg(frame, out, MAX_JPEG);
  if (!size) {
    err = "JPEG failed";
    free(out);
    return nullptr;
  }
  return out;
}

static void appendBase64(String& body, const uint8_t* data, size_t size) {
  unsigned char out[1028];
  for (size_t off = 0; off < size; off += 768) {   // multiple of 3: only the last piece gets padding
    size_t n = min((size_t)768, size - off), olen = 0;
    mbedtls_base64_encode(out, sizeof(out), &olen, data + off, n);
    body.concat((const char*)out, olen);
  }
}

static void sendSlot(int lcd) {
  pendSlot[lcd] = false;
  const String& name = slotFile[lcd];
  if (!name.length()) {
    slotMsg[lcd] = "";
    return;
  }
  if (!gateIp.length()) {
    slotMsg[lcd] = "no Times Gate set";
    return;
  }
  String path = "/m/" + name;
  if (!LittleFS.exists(path)) {
    slotMsg[lcd] = "file missing";
    return;
  }
  String body, err;
  if (name.endsWith(".tgt")) {
    size_t size;
    if (!ensureTpl(lcd)) return;
    uint8_t* jpeg = renderJpeg(name, tpl[lcd], size, err);
    if (!jpeg) {
      slotMsg[lcd] = err;
      return;
    }
    body.reserve(size * 4 / 3 + 256);
    body = "{\"Command\":\"Draw/SendHttpGif\",\"LcdArray\":" + lcdArray(lcd) +
           ",\"PicNum\":1,\"PicWidth\":128,\"PicOffset\":0,\"PicID\":" + String(nextPicId()) +
           ",\"PicSpeed\":1000,\"PicData\":\"";
    appendBase64(body, jpeg, size);
    free(jpeg);
    body += "\"}";
  } else if (name.endsWith(".gif")) {
    body = "{\"Command\":\"Device/PlayGif\",\"LcdArray\":" + lcdArray(lcd) + ",\"FileName\":[\"http://" +
           WiFi.localIP().toString() + "/m/" + name + "\"]}";
  } else {
    File f = LittleFS.open(path, "r");
    size_t size = f.size();
    if (size > MAX_JPEG) {
      f.close();
      slotMsg[lcd] = "image too large";
      return;
    }
    body.reserve(size * 4 / 3 + 256);
    body = "{\"Command\":\"Draw/SendHttpGif\",\"LcdArray\":" + lcdArray(lcd) +
           ",\"PicNum\":1,\"PicWidth\":128,\"PicOffset\":0,\"PicID\":" + String(nextPicId()) +
           ",\"PicSpeed\":1000,\"PicData\":\"";
    uint8_t in[768];              // multiple of 3: only the last piece gets padding
    unsigned char out[1028];
    while (f.available()) {
      size_t n = f.read(in, sizeof(in)), olen = 0;
      mbedtls_base64_encode(out, sizeof(out), &olen, in, n);
      body.concat((const char*)out, olen);
    }
    f.close();
    body += "\"}";
  }
  bool ok = gatePost(gateIp, body, 25000, err);
  slotMsg[lcd] = err;
  gateOk = ok || err.startsWith("code");
  Serial.printf("Screen %d <- %s: %s (free heap %u)\n", lcd + 1, name.c_str(), err.c_str(), ESP.getFreeHeap());
}

static bool pingGate(const String& ip) {
  String err;
  return gatePost(ip, "{\"Command\":\"Channel/GetOnOffScreen\"}", 4000, err);
}

static void scanForGate() {
  IPAddress me = WiFi.localIP();
  for (int i = 1; i < 255; i++) {
    if (i == me[3]) continue;
    IPAddress ip(me[0], me[1], me[2], i);
    if (i % 8 == 0) {
      scanMsg = "searching ... " + String(i * 100 / 254) + " %";
      drawStatus();
    }
    server.handleClient();
    WiFiClient c;
    bool open = c.connect(ip, 9000, 150);
    c.stop();
    if (open && pingGate(ip.toString())) {
      gateIp = ip.toString();
      gateOk = true;
      prefs.putString("ip", gateIp);
      scanMsg = "";
      Serial.printf("Times Gate found: %s\n", gateIp.c_str());
      resendAll();
      return;
    }
  }
  scanMsg = "no Times Gate found";
  Serial.println("Search found nothing");
}

// ---- Web server ------------------------------------------------------------------
static String cleanFileName(String name) {
  name.toLowerCase();
  int slash = max(name.lastIndexOf('/'), name.lastIndexOf('\\'));
  if (slash >= 0) name = name.substring(slash + 1);
  String ext;
  if (name.endsWith(".gif")) ext = ".gif";
  else if (name.endsWith(".tgt")) ext = ".tgt";
  else if (name.endsWith(".jpg") || name.endsWith(".jpeg")) ext = ".jpg";
  else return "";
  name = name.substring(0, name.lastIndexOf('.'));
  String out;
  for (size_t i = 0; i < name.length() && out.length() < 24; i++) {
    char ch = name[i];
    if (isAlphaNumeric(ch) || ch == '-' || ch == '_') out += ch;
  }
  return out.length() ? out + ext : String("");
}

static void sendJson(int code, const String& json) {
  server.sendHeader("Access-Control-Allow-Origin", "*");
  server.send(code, "application/json", json);
}

static void handleStatus() {
  String j = "{\"ip\":\"" + WiFi.localIP().toString() + "\",\"mode\":\"" + (pcMode ? "pc" : "idle") +
             "\",\"gate\":\"" + gateIp + "\",\"gateOk\":" +
             (gateOk ? "true" : "false") + ",\"bright\":" + String(brightness) + ",\"busy\":" +
             (working ? "true" : "false") + ",\"scan\":\"" + scanMsg + "\",\"free\":" +
             String(LittleFS.totalBytes() - LittleFS.usedBytes()) + ",\"total\":" + String(LittleFS.totalBytes()) +
             ",\"heap\":" + String(ESP.getFreeHeap()) + ",\"fw\":\"" STATION_FW "\",\"board\":\"" STATION_BOARD "\",\"slots\":[";
  for (int i = 0; i < LCD_COUNT; i++) {
    j += "{\"f\":\"" + slotFile[i] + "\",\"msg\":\"" + (pendSlot[i] ? String("waiting") : slotMsg[i]) + "\"}";
    if (i < LCD_COUNT - 1) j += ",";
  }
  j += "],\"sources\":[";
  bool firstSrc = true;
  for (int i = 0; i < LCD_COUNT; i++) {
    if (tpl[i].file != "/m/" + slotFile[i]) continue;
    for (const TplSource& src : tpl[i].sources) {
      if (!firstSrc) j += ",";
      firstSrc = false;
      String e = src.error;
      e.replace("\"", "'");
      j += "{\"lcd\":" + String(i) + ",\"name\":\"" + src.name + "\",\"fetched\":" + (src.fetched ? "true" : "false") +
           ",\"ago\":" + String(src.lastMs ? (millis() - src.lastMs) / 1000 : -1) + ",\"error\":\"" + e + "\"}";
    }
  }
  j += "],\"files\":[";
  File dir = LittleFS.open("/m");
  bool first = true;
  for (File f = dir.openNextFile(); f; f = dir.openNextFile()) {
    if (!first) j += ",";
    first = false;
    j += "{\"n\":\"" + String(f.name()) + "\",\"s\":" + String(f.size()) + "}";
  }
  j += "]}";
  sendJson(200, j);
}

static bool setGate(String ip) {
  ip.trim();
  IPAddress parsed;
  if (ip.length() && !parsed.fromString(ip)) return false;
  if (ip == gateIp) return true;
  gateIp = ip;
  gateOk = false;
  prefs.putString("ip", gateIp);
  pendPing = true;
  resendAll();
  dirty = true;
  return true;
}

static void handleGate() {
  if (!setGate(server.arg("ip"))) return sendJson(400, "{\"error\":\"not a valid IP address\"}");
  handleStatus();
}

static void handleHello() {
  if (server.hasArg("gate")) setGate(server.arg("gate"));
  uint32_t appPic = strtoul(server.arg("pic").c_str(), nullptr, 10);
  if (appPic > picId) picId = appPic;   // the Times Gate ignores images with a lower number than the last one
  long ttl = server.hasArg("ttl") ? server.arg("ttl").toInt() : 60;
  bool was = pcMode;
  pcMode = true;
  pcSeenMs = millis();
  pcTtlMs = (uint32_t)constrain(ttl, 10L, 3600L) * 1000;
  if (!was) {
    Serial.println("PC mode");
    dirty = true;
  }
  sendJson(200, String("{\"mode\":\"pc\",\"was\":\"") + (was ? "pc" : "idle") + "\",\"busy\":" + (working ? "true" : "false") + "}");
}

static void enterIdle(const char* why) {
  if (!pcMode) return;
  pcMode = false;
  Serial.printf("Idle mode (%s)\n", why);
  resendAll();
  dirty = true;
}

static void handleBye() {
  enterIdle("PC signed off");
  sendJson(200, "{\"mode\":\"idle\"}");
}

static void handleAssign() {
  int lcd = server.arg("lcd").toInt();
  String f = server.arg("f");
  if (!server.hasArg("lcd") || lcd < 0 || lcd >= LCD_COUNT) return sendJson(400, "{\"error\":\"lcd must be 0 to 4\"}");
  if (f.length() && !LittleFS.exists("/m/" + f)) return sendJson(404, "{\"error\":\"file not found\"}");
  slotFile[lcd] = f;
  slotMsg[lcd] = "";
  prefs.putString(("slot" + String(lcd)).c_str(), f);
  pendSlot[lcd] = f.length() > 0;
  dirty = true;
  handleStatus();
}

static void handleResend() {
  resendAll();
  handleStatus();
}

static void handleBrightness() {
  brightness = constrain(server.arg("v").toInt(), 0, 100);
  prefs.putInt("bright", brightness);
  pendBright = true;
  dirty = true;
  handleStatus();
}

static void handleDelete() {
  String f = server.arg("f");
  if (!f.length() || f.indexOf('/') >= 0 || !LittleFS.remove("/m/" + f)) return sendJson(404, "{\"error\":\"file not found\"}");
  for (int s = 0; s < LCD_COUNT; s++) {
    if (slotFile[s] == f) {
      slotFile[s] = "";
      slotMsg[s] = "";
      prefs.putString(("slot" + String(s)).c_str(), "");
    }
  }
  dirty = true;
  handleStatus();
}

static void flushUpload() {
  if (!uploadLen) return;
  if (uploadFile && !uploadErr.length()) {
    if (LittleFS.totalBytes() - LittleFS.usedBytes() < uploadLen + 16384) uploadErr = "storage full";
    else if (uploadFile.write(uploadBuf, uploadLen) != uploadLen) uploadErr = "write error";
  }
  uploadLen = 0;
}

static void handleUploadData() {
  HTTPUpload& up = server.upload();
  if (pcMode) pcSeenMs = millis();   // a long upload from the app counts as a sign of life
  if (up.status == UPLOAD_FILE_START) {
    uploadErr = "";
    uploadLen = 0;
    uploadName = cleanFileName(up.filename);
    if (!uploadBuf) uploadBuf = (uint8_t*)malloc(UPLOAD_BUF);
    if (!uploadName.length()) uploadErr = "only .jpg, .gif and .tgt with a name of letters and digits";
    else if (!uploadBuf) uploadErr = "out of memory";
    else uploadFile = LittleFS.open("/m/_upload.tmp", "w");
    if (!uploadErr.length() && !uploadFile) uploadErr = "storage not writable";
  } else if (up.status == UPLOAD_FILE_WRITE) {
    if (uploadFile && !uploadErr.length()) {
      size_t off = 0;
      while (off < up.currentSize) {
        size_t n = min(UPLOAD_BUF - uploadLen, up.currentSize - off);
        memcpy(uploadBuf + uploadLen, up.buf + off, n);
        uploadLen += n;
        off += n;
        if (uploadLen == UPLOAD_BUF) flushUpload();
      }
    }
  } else if (up.status == UPLOAD_FILE_END || up.status == UPLOAD_FILE_ABORTED) {
    flushUpload();
    if (uploadFile) uploadFile.close();
    if (up.status == UPLOAD_FILE_ABORTED) uploadErr = "aborted";
  }
}

static void handleUploadDone() {
  if (!uploadErr.length() && !uploadName.length()) uploadErr = "no file received";
  if (uploadErr.length()) {
    LittleFS.remove("/m/_upload.tmp");
    return sendJson(400, "{\"error\":\"" + uploadErr + "\"}");
  }
  LittleFS.remove("/m/" + uploadName);
  LittleFS.rename("/m/_upload.tmp", "/m/" + uploadName);
  // Screens showing this file get the new version (in idle mode)
  for (int s = 0; s < LCD_COUNT; s++) if (slotFile[s] == uploadName) pendSlot[s] = true;
  // /upload?lcd=0..4: put the file on this screen right away. What was assigned there before is
  // deleted once no other screen shows it - so there is only ever the current file per screen.
  if (server.hasArg("lcd")) {
    int lcd = server.arg("lcd").toInt();
    if (lcd >= 0 && lcd < LCD_COUNT) {
      String old = slotFile[lcd];
      slotFile[lcd] = uploadName;
      slotMsg[lcd] = "";
      pendSlot[lcd] = true;
      prefs.putString(("slot" + String(lcd)).c_str(), uploadName);
      bool used = false;
      for (int s = 0; s < LCD_COUNT; s++) used |= slotFile[s] == old;
      if (old.length() && old != uploadName && !used) LittleFS.remove("/m/" + old);
    }
  }
  Serial.printf("Uploaded: %s\n", uploadName.c_str());
  dirty = true;
  sendJson(200, "{\"ok\":true,\"name\":\"" + uploadName + "\"}");
  uploadName = "";
}

static void handleRender() {
  String name = server.arg("f");
  if (!name.endsWith(".tgt") || name.indexOf('/') >= 0) return sendJson(400, "{\"error\":\"f must be a .tgt file\"}");
  size_t size;
  String err;
  TplState st;
  int lcd = -1;
  for (int i = 0; i < LCD_COUNT; i++) if (slotFile[i] == name && ensureTpl(i)) lcd = i;
  if (lcd < 0 && !loadTemplateInfo("/m/" + name, st, err)) return sendJson(500, "{\"error\":\"" + err + "\"}");
  uint8_t* jpeg = renderJpeg(name, lcd >= 0 ? tpl[lcd] : st, size, err);
  if (!jpeg) return sendJson(500, "{\"error\":\"" + err + "\"}");
  server.sendHeader("Cache-Control", "no-store");
  server.send_P(200, "image/jpeg", (const char*)jpeg, size);
  free(jpeg);
}

static void handleNotFound() {
  String uri = server.uri();
  if (uri.startsWith("/m/") && uri.indexOf("..") < 0 && LittleFS.exists(uri)) {
    File f = LittleFS.open(uri, "r");
    server.streamFile(f, uri.endsWith(".gif") ? "image/gif" : "image/jpeg");
    f.close();
    return;
  }
  sendJson(404, "{\"error\":\"not found\"}");
}

static const char PAGE[] PROGMEM = R"HTML(<!DOCTYPE html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>Times Gate Station</title>
<style>body{background:#15161a;color:#d8d9de;font:14px "Segoe UI",sans-serif;margin:16px;max-width:760px}
h2{font-size:14px;margin:18px 0 8px}input,select,button{background:#24262d;color:#d8d9de;border:1px solid #353741;border-radius:4px;padding:5px 8px;font:inherit}
button{cursor:pointer}.row{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin:6px 0}.m{color:#8a8c95}.bad{color:#ff7b72}.ok{color:#4cc66a}
img{width:64px;height:64px;background:#000;border-radius:4px;object-fit:contain}</style></head><body>
<h1 style="font-size:18px">Times Gate Station</h1><div id="top" class="m">loading ...</div>
<p class="m">Usually configured from the PC app. While the app runs (PC mode) the station stays quiet; without the PC (idle mode) it supplies the screens below.</p>
<h2>Times Gate</h2><div class="row"><input id="ip" placeholder="IP address"><button onclick="q('/gate?ip='+encodeURIComponent(ip.value))">Save</button>
<button onclick="q('/scan')">Search</button><span id="gs"></span></div>
<div class="row">Brightness <input id="br" type="range" min="0" max="100" onchange="q('/brightness?v='+this.value)">
<button onclick="q('/resend')">Send all again</button></div>
<h2>Screens in idle mode</h2><div id="slots"></div>
<h2>Files <span id="free" class="m"></span></h2><div id="files"></div>
<div class="row"><input id="f" type="file" accept=".jpg,.jpeg,.gif" multiple><button onclick="up()">Upload</button><span id="us" class="m"></span></div>
<p class="m">Images: JPEG 128&times;128. Animations: GIF 128&times;128. Live widgets (.tgt) come from the PC app.</p>
<script>
let last='';
async function q(u){try{const r=await fetch(u);const j=await r.json();if(j.error)alert(j.error);else if(j.slots)show(j)}catch(e){top.textContent='Station not reachable'}}
function show(s){const key=JSON.stringify([s.slots,s.files,s.gate,s.gateOk,s.scan]);
document.getElementById('top').textContent='Station '+s.ip+' · '+(s.mode==='pc'?'PC mode':'idle mode')+(s.busy?' · sending ...':'')+(s.scan?' · '+s.scan:'');
if(document.activeElement!==ip)ip.value=s.gate;br.value=s.bright;
gs.textContent=s.gate?(s.gateOk?'reachable':'not reachable'):'';gs.className=s.gateOk?'ok':'bad';
free.textContent='· '+Math.round(s.free/1024)+' of '+Math.round(s.total/1024)+' KB free';
if(key===last)return;last=key;
slots.innerHTML=s.slots.map((x,i)=>'<div class="row">Screen '+(i+1)+' <select onchange="q(\'/assign?lcd='+i+'&f=\'+encodeURIComponent(this.value))"><option value="">(leave alone)</option>'+
s.files.map(f=>'<option'+(f.n===x.f?' selected':'')+'>'+f.n+'</option>').join('')+'</select> <span class="'+(x.msg==='ok'?'ok':'bad')+'">'+x.msg+'</span></div>').join('');
files.innerHTML=s.files.map(f=>'<div class="row"><img src="'+(f.n.endsWith('.tgt')?'/render?f=':'/m/')+f.n+'"> '+f.n+' <span class="m">'+Math.round(f.s/1024)+' KB</span> <button onclick="if(confirm(\'Delete?\'))q(\'/delete?f='+f.n+'\')">Delete</button></div>').join('')||'<span class="m">none yet</span>';}
async function up(){for(const file of f.files){us.textContent=file.name+' ...';const d=new FormData();d.append('file',file);
try{const j=await (await fetch('/upload',{method:'POST',body:d})).json();us.textContent=j.error?file.name+': '+j.error:'done';if(j.error)break}catch(e){us.textContent='Error';break}}
f.value='';last='';q('/status')}
q('/status');setInterval(()=>q('/status'),3000);
</script></body></html>)HTML";

// ---- Buttons -------------------------------------------------------------------
static void handleButtons() {
  static bool aWas = false, bWas = false, bLong = false;
  static uint32_t bSince = 0;
#ifdef HAS_DISPLAY
  bool a = digitalRead(BTN_A) == LOW;
#else
  bool a = false;
#endif
  bool b = digitalRead(BTN_B) == LOW;
  if (a && !aWas) {
    resendAll();
    dirty = true;
  }
  if (b && !bWas) {
    bSince = millis();
    bLong = false;
  }
  if (b && !bLong && millis() - bSince > 3000) {
    bLong = true;
    showMessage("WiFi settings", "are deleted,", "restarting ...");
    WiFiManager wm;
    wm.resetSettings();
    delay(1500);
    ESP.restart();
  }
  if (!b && bWas && !bLong && millis() - bSince > 30) {
#ifndef HAS_DISPLAY
    resendAll();   // the only button: supply all screens again
    bWas = b;
    return;
#endif
    brightness = brightness >= 100 ? 25 : brightness + 25;
    prefs.putInt("bright", brightness);
    pendBright = true;
    dirty = true;
  }
  aWas = a;
  bWas = b;
}

// ---- Start ---------------------------------------------------------------------
void setup() {
  Serial.begin(115200);
#ifdef HAS_DISPLAY
  pinMode(BTN_A, INPUT);
  tft.init();
  tft.setRotation(1);
#endif
  pinMode(BTN_B, INPUT_PULLUP);
  Serial.printf("MightY's Times Gate station %s (%s)\n", STATION_FW, STATION_BOARD);
  showMessage("Station", "starting ...");

  prefs.begin("gate", false);
  gateIp = prefs.getString("ip", "");
  brightness = prefs.getInt("bright", 80);
  picId = prefs.getUInt("pic", 0);
  for (int i = 0; i < LCD_COUNT; i++) {
    slotFile[i] = prefs.getString(("slot" + String(i)).c_str(), "");
    pendSlot[i] = slotFile[i].length() > 0;
  }

  if (!LittleFS.begin(false)) {
    showMessage("Storage", "is being set up,", "takes about 1 minute");
    Serial.println("Formatting the file system ...");
    LittleFS.begin(true);
  }
  LittleFS.mkdir("/m");
  LittleFS.remove("/m/_upload.tmp");
  Serial.printf("File system: %u KB free of %u KB\n", (unsigned)((LittleFS.totalBytes() - LittleFS.usedBytes()) / 1024),
                (unsigned)(LittleFS.totalBytes() / 1024));

  WiFi.mode(WIFI_STA);
  WiFi.setHostname(HOST_NAME);
  // WiFi: the saved network, otherwise the setup hotspot "TimesGate-Setup" - or the app sends the settings over USB
  WiFiManager wm;
  wm.setAPCallback([](WiFiManager*) { showMessage("WiFi setup", "Connect to WiFi", "\"TimesGate-Setup\""); });
  wm.setConfigPortalBlocking(false);
  showMessage("WiFi", "connecting ...");
  if (!wm.autoConnect(AP_NAME)) {
    portal = &wm;
    // A saved network that isn't there yet (e.g. the router is still starting after a power cut): try again later
    bool saved = wm.getWiFiIsSaved();
    uint32_t since = millis();
    while (!wifiUp()) {
      if (saved && millis() - since > 180000) ESP.restart();
      wm.process();
      handleSerial();
      handleButtons();
      delay(5);
    }
    portal = nullptr;
    wm.stopConfigPortal();
    WiFi.mode(WIFI_STA);
  }
  WiFi.setSleep(false);   // power saving makes uploads and the Times Gate's downloads much slower
  MDNS.begin(HOST_NAME);
  configTime(0, 0, "pool.ntp.org", "time.nist.gov");

  server.on("/", []() { server.send_P(200, "text/html; charset=utf-8", PAGE); });
  server.on("/status", handleStatus);
  server.on("/hello", handleHello);
  server.on("/bye", handleBye);
  server.on("/gate", handleGate);
  server.on("/scan", []() { pendScan = true; scanMsg = "searching ..."; handleStatus(); });
  server.on("/assign", handleAssign);
  server.on("/resend", handleResend);
  server.on("/brightness", handleBrightness);
  server.on("/delete", handleDelete);
  server.on("/render", handleRender);
  server.on("/upload", HTTP_POST, handleUploadDone, handleUploadData);
  server.onNotFound(handleNotFound);
  server.begin();
  Serial.printf("Connected. Control page: http://%s/ or http://%s.local/ (free heap %u)\n",
                WiFi.localIP().toString().c_str(), HOST_NAME, ESP.getFreeHeap());
  lastPingMs = millis();
  // After a restart, first give a running PC app the chance to report (it does every 15 s),
  // so the two don't send to the Times Gate at the same time
  pcMode = true;
  pcSeenMs = millis();
  pcTtlMs = 20000;
}

void loop() {
  server.handleClient();
  handleButtons();
  handleSerial();

  if (pcMode && millis() - pcSeenMs > pcTtlMs) enterIdle("no word from the PC");

  // Live widgets: a new image every minute (feed: every page), and when their data changed
  if (timeKnown()) {
    time_t now = time(nullptr);
    for (int i = 0; i < LCD_COUNT; i++) {
      if (!ensureTpl(i)) continue;
      uint32_t every = tpl[i].perPage ? tpl[i].pageS : tpl[i].refreshS;
      uint32_t key = (uint32_t)(now / max<uint32_t>(1, every)) * 1000 + tpl[i].version % 1000;
      if (key != tplKey[i]) {
        tplKey[i] = key;
        pendSlot[i] = true;
      }
    }
  }

  // In idle mode the live widgets fetch their data themselves (one source per pass, the PC has it otherwise)
  if (!pcMode && !working && WiFi.status() == WL_CONNECTED) {
    bool done = false;
    for (int i = 0; i < LCD_COUNT && !done; i++) {
      if (!slotFile[i].endsWith(".tgt") || tpl[i].file != "/m/" + slotFile[i]) continue;
      for (TplSource& src : tpl[i].sources) {
        if (src.lastMs && millis() - src.lastMs < src.everyMs) continue;
        String err;
        uint32_t t0 = millis();
        bool changed = fetchSource(src, tpl[i], err);
        Serial.printf("Screen %d: %s %s (%u ms, free heap %u)\n", i + 1, src.name.c_str(),
                      err.length() ? err.c_str() : changed ? "new data" : "unchanged", (unsigned)(millis() - t0), ESP.getFreeHeap());
        // after an error try again in two minutes
        if (err.length() && src.everyMs > 120000) src.lastMs = millis() - src.everyMs + 120000;
        src.error = err;
        done = true;
        break;
      }
    }
  }

  // Work through the jobs from the web server and the buttons one after another.
  // In PC mode the app talks to the Times Gate itself; the jobs wait until idle mode.
  if (pendScan) {
    pendScan = false;
    scanForGate();
    dirty = true;
  } else if (gateIp.length() && !pcMode) {
    bool any = pendPing || pendBright;
    for (int i = 0; i < LCD_COUNT; i++) any |= pendSlot[i];
    if (any) {
      working = true;
      drawStatus();
      if (pendPing) {
        pendPing = false;
        gateOk = pingGate(gateIp);
      }
      if (pendBright && !pcMode) {
        pendBright = false;
        String err;
        gatePost(gateIp, "{\"Command\":\"Channel/SetBrightness\",\"Brightness\":" + String(brightness) + "}", 8000, err);
      }
      // The PC may report back in the middle (handled while waiting for the Times Gate): stop after the current command
      for (int i = 0; i < LCD_COUNT && !pcMode; i++) if (pendSlot[i]) sendSlot(i);
      working = false;
      dirty = true;
      lastPingMs = millis();
    } else if (millis() - lastPingMs > 60000) {
      lastPingMs = millis();
      bool was = gateOk;
      gateOk = pingGate(gateIp);
      // The Times Gate was gone and is back (e.g. switched on again): supply everything again
      if (gateOk && !was) resendAll();
      if (gateOk != was) dirty = true;
    }
  }
  if (dirty) drawStatus();
  delay(2);
}
