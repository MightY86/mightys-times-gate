#pragma once
#include <Preferences.h>
#include <mbedtls/gcm.h>
#include <mbedtls/md.h>
#include "google-roots.h"

// channel ID : hex(12 byte IV || encrypted key || 16 byte tag).
// Never use a template-controlled host or redirect with an API credential.
static bool youtubeRequest(const String& source, String& url, String& key) {
  if (!source.startsWith("UC") || source.indexOf(':') != 24 || source.length() < 121 ||
      source.length() > 337 || source.length() % 2 == 0) return false;
  for (int i = 0; i < 24; ++i)
    if (!isAlphaNumeric(source[i]) && source[i] != '-' && source[i] != '_') return false;
  uint8_t bytes[156], secret[32], plain[129] = {};
  size_t size = (source.length() - 25) / 2;
  for (size_t i = 0; i < size; ++i) {
    int p = 25 + i * 2;
    if (!isHexadecimalDigit(source[p]) || !isHexadecimalDigit(source[p+1])) return false;
    char pair[] = {source[p], source[p+1], 0};
    bytes[i] = strtoul(pair, nullptr, 16);
  }
  Preferences settings;
  if (!settings.begin("gate", true)) return false;
  String pairing = settings.getString("otaKey", "");
  settings.end();
  const char label[] = "timesgate:youtube:v1";
  if (pairing.length() != 64 || mbedtls_md_hmac(mbedtls_md_info_from_type(MBEDTLS_MD_SHA256),
      (const uint8_t*)pairing.c_str(), pairing.length(), (const uint8_t*)label, sizeof(label)-1, secret)) return false;
  mbedtls_gcm_context ctx;
  mbedtls_gcm_init(&ctx);
  int result = mbedtls_gcm_setkey(&ctx, MBEDTLS_CIPHER_ID_AES, secret, 256);
  if (!result) result = mbedtls_gcm_auth_decrypt(&ctx, size-28, bytes, 12,
    (const uint8_t*)source.c_str(), 24, bytes+size-16, 16, bytes+12, plain);
  mbedtls_gcm_free(&ctx);
  if (result) return false;
  key = (const char*)plain;
  url = "https://www.googleapis.com/youtube/v3/channels?part=statistics&fields=items(statistics(subscriberCount))&id=" + source.substring(0, 24);
  return true;
}
