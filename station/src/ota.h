#pragma once
#include <esp_ota_ops.h>
extern "C" {
#include <mbedtls/constant_time.h>
}
#include <mbedtls/md.h>
#include <mbedtls/sha256.h>

// Only the USB installer receives the pairing secret. The LAN sees one-use
// authorizations for a particular board, image length and SHA-256 digest.
namespace ota {
static String nonce, expected;
static uint32_t issued;
static size_t length, written;
static esp_ota_handle_t handle;
static const esp_partition_t* target;
static mbedtls_sha256_context sha;
static bool active, complete;

static const esp_partition_t* slot() {
  auto next = esp_ota_get_next_update_partition(nullptr);
  return next && next->address != esp_ota_get_running_partition()->address ? next : nullptr;
}

static String hex(const uint8_t* bytes, size_t n) {
  const char* digits = "0123456789abcdef";
  String out;
  out.reserve(n * 2);
  for (size_t i = 0; i < n; ++i) {
    out += digits[bytes[i] >> 4];
    out += digits[bytes[i] & 15];
  }
  return out;
}

static String randomHex() {
  uint8_t bytes[32];
  esp_fill_random(bytes, sizeof(bytes));
  return hex(bytes, sizeof(bytes));
}

static String id() {
  uint64_t mac = ESP.getEfuseMac();
  return hex((uint8_t*)&mac, 6);
}

static void pair() {
  // Single-slot boards also pair over USB for encrypted widget credentials.
  String key = prefs.getString("otaKey", "");
  if (key.length() != 64) {
    key = randomHex();
    if (key.length() != 64 || !prefs.putString("otaKey", key)) return;
  }
  Serial.println("TGS-PAIR {\"id\":\"" + id() + "\",\"key\":\"" + key + "\"}");
}

static String sign(const String& text) {
  String key = prefs.getString("otaKey", "");
  uint8_t digest[32];
  if (key.length() != 64 || mbedtls_md_hmac(mbedtls_md_info_from_type(MBEDTLS_MD_SHA256),
      (const uint8_t*)key.c_str(), key.length(), (const uint8_t*)text.c_str(), text.length(), digest)) return "";
  return hex(digest, 32);
}

static void challenge() {
  auto part = slot();
  String client = server.arg("client");
  if (!part || client.length() != 32) return server.send(409, "text/plain", "USB");
  for (char c : client) if (!isHexadecimalDigit(c)) return server.send(400);
  nonce = randomHex();
  issued = millis();
  String proof = sign("station:" + client + ":" + nonce + ":" + STATION_BOARD + ":" + STATION_FW + ":" + String(part->size));
  server.send(200, "application/json", "{\"id\":\"" + id() + "\",\"nonce\":\"" + nonce + "\",\"board\":\"" STATION_BOARD
    "\",\"version\":\"" STATION_FW "\",\"size\":" + String(part->size) + ",\"proof\":\"" + proof + "\"}");
}

static void cancel() {
  if (active) {
    esp_ota_abort(handle);
    mbedtls_sha256_free(&sha);
  }
  active = complete = false;
}

static void upload() {
  auto& file = server.upload();
  if (file.status == UPLOAD_FILE_START) {
    cancel();
    target = slot();
    expected = server.arg("sha");
    length = server.arg("size").toInt();
    String auth = server.arg("auth");
    if (!target || !length || length > target->size || expected.length() != 64 ||
        nonce.length() != 64 || millis() - issued > 60000 || auth.length() != 64) return;
    String mac = sign("flash:" + nonce + ":" + STATION_BOARD + ":" + String(length) + ":" + expected);
    if (mac.length() != 64 || mbedtls_ct_memcmp(mac.c_str(), auth.c_str(), 64)) return;
    nonce = "";
    if (esp_ota_begin(target, OTA_WITH_SEQUENTIAL_WRITES, &handle) != ESP_OK) return;
    active = true;
    written = 0;
    mbedtls_sha256_init(&sha);
    if (mbedtls_sha256_starts_ret(&sha, 0)) cancel();
  } else if (active && file.status == UPLOAD_FILE_WRITE) {
    if (file.currentSize > length - written ||
        mbedtls_sha256_update_ret(&sha, file.buf, file.currentSize) ||
        esp_ota_write(handle, file.buf, file.currentSize) != ESP_OK) return cancel();
    written += file.currentSize;
  } else if (active && file.status == UPLOAD_FILE_END) {
    uint8_t digest[32];
    if (written != length || mbedtls_sha256_finish_ret(&sha, digest) || hex(digest, 32) != expected) return cancel();
    mbedtls_sha256_free(&sha);
    active = false;
    complete = esp_ota_end(handle) == ESP_OK;
  } else if (file.status == UPLOAD_FILE_ABORTED) cancel();
}

static void finish() {
  bool ok = complete;
  cancel();
  if (!ok || esp_ota_set_boot_partition(target) != ESP_OK) return server.send(400, "text/plain", "Update rejected");
  server.send(200, "application/json", "{\"ok\":true}");
  delay(500);
  ESP.restart();
}

static void setup() {
  server.on("/ota", HTTP_GET, challenge);
  server.on("/ota", HTTP_POST, finish, upload);
}
} // namespace ota
