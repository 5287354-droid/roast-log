#pragma once
// 出来事の記録（SOFT_V3 7.1 の lastEvents）。最大 32 件の輪。Arduino に依存しない（native テスト対象）。
// NVS には blob 1 つ（約 520 バイト）として書く。書き込みの頻度を抑えるため:
//   - 直前と同じ出来事（同じ起動の中で、種類と値が同じ）は、新しい行を作らず count を増やす
//   - 新しい行ができたときは EVENT_FLUSH_NEW_MS（60 秒）以上、count だけが増えたときは EVENT_FLUSH_COUNT_MS（10 分）以上あけて書く
//   - 最初の 1 回（起動の理由）だけは、すぐ書く
#include <stdint.h>
#include <string.h>
#include <string>
#include "../include/config.h"

enum EvCode : uint8_t {
  EV_NONE = 0,
  EV_BOOT,          // arg = リセットの理由（esp_reset_reason_t）
  EV_BTN_SHORT,     // 短押し（60 秒の受付）
  EV_BTN_LONG,      // 10 秒長押し → 初期設定モードへ
  EV_BTN_EXPIRED,   // 10 秒を超えたが、13 秒を過ぎて離された（何もしない）
  EV_BTN_STUCK,     // 15 秒を超えて押されたまま
  EV_SETUP_ENTER,   // 初期設定モードに入った。arg: 1=ボタン 2=Wi-Fi 未設定で起動
  EV_SETUP_EXIT,    // 出た。arg: 1=10 分で時間切れ 2=設定が通った 3=AP を止めた
  EV_WIFI_DISC,     // STA の切断。arg = 理由コード
  EV_NVS_FAIL,      // NVS の書き込み失敗。arg: 1=設定 2=Wi-Fi 3=出来事
  EV_WIFI_SAVE,     // /wifi・Improv の試しにつなぐ。arg: 0=成功 1=パスワード違い 2=見つからない 3=タイムアウト
  EV_COUNT
};
static const char* const kEvNames[EV_COUNT] = {"none", "boot", "btn_short", "btn_long", "btn_expired", "btn_stuck", "setup_enter", "setup_exit", "wifi_disc", "nvs_fail", "wifi_save"};

typedef void (*EventHookFn)(uint8_t code, uint16_t arg);   // 出来事を残す関数（main.cpp が渡す）

struct EvEntry {       // 16 バイト
  uint32_t boot;       // 起動の通し番号（bootCount）
  uint32_t up;         // その起動からの秒
  uint16_t arg;
  uint16_t count;
  uint8_t code, pad0, pad1, pad2;
};

class EventLog {
 public:
  static const int N = EVENT_LOG_N;
  static const size_t BLOB_BYTES = 4 + N * sizeof(EvEntry);

  // 戻り値 true = 新しい行を作った、false = 直前にまとめた
  bool add(uint8_t code, uint16_t arg, uint32_t boot, uint32_t upSec) {
    dirty_ = true;
    if (n_ > 0) {
      EvEntry& l = ents_[(head_ + N - 1) % N];
      if (l.code == code && l.arg == arg && l.boot == boot) {
        if (l.count < 65535) l.count++;
        l.up = upSec;
        if (!dirtyNew_) dirtyCount_ = true;
        return false;
      }
    }
    EvEntry& e = ents_[head_];
    e.boot = boot; e.up = upSec; e.arg = arg; e.count = 1; e.code = code; e.pad0 = e.pad1 = e.pad2 = 0;
    head_ = (head_ + 1) % N;
    if (n_ < N) n_++;
    dirtyNew_ = true;
    return true;
  }
  int size() const { return n_; }
  const EvEntry& at(int i) const { return ents_[(head_ + N - n_ + i) % N]; }   // 0 = いちばん古い

  // 書いてよい時機か。first=まだ一度も書いていない
  bool shouldFlush(uint32_t now) const {
    if (!dirty_) return false;
    if (!everFlushed_) return true;
    uint32_t gap = dirtyNew_ ? EVENT_FLUSH_NEW_MS : EVENT_FLUSH_COUNT_MS;
    return (int32_t)(now - lastFlush_) >= (int32_t)gap;
  }
  void flushed(uint32_t now) { dirty_ = dirtyNew_ = dirtyCount_ = false; everFlushed_ = true; lastFlush_ = now; }
  bool dirty() const { return dirty_; }

  void serialize(uint8_t* out) const {   // BLOB_BYTES
    out[0] = 0xE1; out[1] = (uint8_t)head_; out[2] = (uint8_t)n_; out[3] = 0;
    memcpy(out + 4, ents_, sizeof ents_);
  }
  bool load(const uint8_t* in, size_t len) {
    if (len != BLOB_BYTES || in[0] != 0xE1 || in[1] >= N || in[2] > N) return false;
    head_ = in[1]; n_ = in[2];
    memcpy(ents_, in + 4, sizeof ents_);
    dirty_ = dirtyNew_ = dirtyCount_ = false;
    return true;
  }

  // JSON 配列（古い順）。パスワードなどは入っていない
  std::string toJson() const {
    std::string o = "[";
    for (int i = 0; i < n_; i++) {
      const EvEntry& e = at(i);
      char b[140];
      snprintf(b, sizeof b, "%s{\"boot\":%u,\"up\":%u,\"ev\":\"%s\",\"arg\":%u,\"count\":%u}", i ? "," : "", (unsigned)e.boot, (unsigned)e.up,
               e.code < EV_COUNT ? kEvNames[e.code] : "unknown", (unsigned)e.arg, (unsigned)e.count);
      o += b;
    }
    return o + "]";
  }

 private:
  EvEntry ents_[N] = {};
  int head_ = 0, n_ = 0;
  bool dirty_ = false, dirtyNew_ = false, dirtyCount_ = false, everFlushed_ = false;
  uint32_t lastFlush_ = 0;
};
