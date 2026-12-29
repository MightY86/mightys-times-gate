// Host-side test of the ESP32 download tracker. No board or Arduino libraries required.
#include "../station/src/gif_download.h"
#include <cassert>

int main() {
  GifDownload gif;
  const char* path = "/m/pc2.gif";
  gif.begin(path, 42);
  gif.served(path, 41, 100, 100, 10); // preview by another client
  gif.served("/m/pc3.gif", 42, 100, 100, 20);
  gif.served(path, 42, 0, 0, 30);
  gif.served(path, 42, 100, 99, 40);
  assert(gif.state(100, 30099) == GifDownload::Waiting);
  assert(gif.state(100, 30100) == GifDownload::Timeout);
  gif.clear();

  gif.begin(path, 42);
  gif.served(path, 42, 100, 100, 100);
  assert(gif.state(200, 2099) == GifDownload::Waiting);
  assert(gif.state(200, 2100) == GifDownload::Ready);
  gif.clear();

  gif.begin(path, 42);
  assert(gif.state(100, 30000) == GifDownload::Waiting);
  gif.served(path, 42, 100, 100, 30001);
  assert(gif.state(100, 30200) == GifDownload::Waiting);
  assert(gif.state(100, 32001) == GifDownload::Ready);

  gif.begin(path, 42);
  assert(gif.state(UINT32_MAX - 100, 29899) == GifDownload::Timeout);
}
