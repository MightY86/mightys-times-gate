// Live widgets on the station: the app renders the building blocks of a widget (background, characters with glow,
// image variants, overlay) and uploads them as one .tgt file. The station puts the current image together from
// them, e.g. once a minute for the clock, and encodes it as JPEG.
#pragma once
#include <Arduino.h>

static const int TPL_SIZE = 128;

/** Puts the image of a .tgt file together for the given UTC time; bgr = 128*128*3 bytes (blue, green, red). */
bool renderTemplate(const String& path, time_t utc, uint8_t* bgr, String& err);

/** Encodes the image as JPEG into out; returns the size, 0 on error. */
size_t encodeJpeg(uint8_t* bgr, uint8_t* out, size_t capacity);
