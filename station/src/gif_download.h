#pragma once
#include <stdint.h>
#include <string>

// The GET may finish before or after the reply to Device/PlayGif.
class GifDownload {
 public:
  void begin(const char* path, uint32_t peer) {
    path_ = path;
    peer_ = peer;
    complete_ = false;
  }

  void served(const char* path, uint32_t peer, size_t expected, size_t written, uint32_t now) {
    if (path_.empty() || path_ != path || peer != peer_ || !expected || written != expected) return;
    complete_ = true;
    finished_ = now;
  }

  enum State { Waiting, Ready, Timeout };
  State state(uint32_t ack, uint32_t now) const {
    // Allow time for playback to start, just like the desktop app.
    if (complete_) return now - finished_ >= 2000 ? Ready : Waiting;
    return now - ack >= 30000 ? Timeout : Waiting;
  }

  void clear() { path_.clear(); }

 private:
  std::string path_;
  uint32_t peer_ = 0, finished_ = 0;
  bool complete_ = false;
};
