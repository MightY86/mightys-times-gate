// Live widgets on the station: the app renders the building blocks of a widget (background, characters with glow,
// image variants, overlay) and uploads them as one .tgt file. The station puts the current image together from
// them - with the time and with data it fetches itself (GitHub, feeds, websites) - and encodes it as JPEG.
#pragma once
#include <Arduino.h>
#include <map>
#include <vector>

static const int TPL_SIZE = 128;

/** A data source of a live widget, fetched by the station itself. */
struct TplSource {
  String name;
  String url;
  String type;          // json | rss | status
  uint32_t everyMs = 600000;
  int count = 9;        // rss: number of headlines
  String fields;        // json: { field: { p: [paths], max, line, k } } as JSON text
  uint32_t lastMs = 0;
  bool fetched = false;
  String error;         // of the last fetch, empty if it worked
};

/** What the station keeps per screen with a live widget. */
struct TplState {
  String file;                              // the .tgt file this state belongs to
  std::vector<TplSource> sources;
  std::map<String, String> data;            // "source.field" -> value (times as Unix seconds)
  uint32_t refreshS = 60;                   // new image at least this often
  int perPage = 0, maxPages = 1;            // paging through a list, e.g. the feed's headlines
  uint32_t pageS = 10;
  String pageList;                          // "source.field" of the list
  uint32_t version = 0;                     // increases when data changed
};

/** Reads sources, initial data and paging of a .tgt file. */
bool loadTemplateInfo(const String& path, TplState& st, String& err);

/** Fetches one source and stores its values in st.data; true if something changed. */
bool fetchSource(TplSource& src, TplState& st, String& err);

/** Number of pages and the current page at this time. */
void templatePage(const TplState& st, time_t utc, int& page, int& pages);

/** Puts the image together for the given UTC time; bgr = 128*128*3 bytes (blue, green, red). */
bool renderTemplate(const String& path, time_t utc, const TplState& st, uint8_t* bgr, String& err);

/** Encodes the image as JPEG into out; returns the size, 0 on error. */
size_t encodeJpeg(uint8_t* bgr, uint8_t* out, size_t capacity);
