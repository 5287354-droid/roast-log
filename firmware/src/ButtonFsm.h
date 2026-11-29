#pragma once
// ボタンの状態機械（SOFT_V3 7.4）。Arduino に依存しない（native テスト対象）。
//  - 20ms ごとに読み、3 回続けて同じなら確定（チャタリング対策）
//  - 起動してから「離されている」を 1 秒見るまで無視（起動時から押されたまま・配線が GND に触れている、を防ぐ）
//  - 短押し（50ms〜5 秒で離した）→ SHORT。60 秒だけ /api/wifi を受け付ける
//  - 10 秒で LED が速い点滅（ARMED）。そこから 3 秒以内に離したときだけ LONG（初期設定モードに入る）
//  - 13 秒を過ぎて離した → EXPIRED（何もしない）。15 秒を超えて押されたまま → STUCK（出来事に残し、離されるまで無視）
#include <stdint.h>
#include "../include/config.h"

class ButtonFsm {
 public:
  enum Event : uint8_t { NONE = 0, SHORT, ARMED, LONG, EXPIRED, STUCK };

  // pressedRaw: 押されているとき true。now: ms
  Event update(uint32_t now, bool pressedRaw) {
    if (!started_) { started_ = true; lastSample_ = now - BUTTON_SAMPLE_MS; relSince_ = now; }
    if ((int32_t)(now - lastSample_) >= (int32_t)BUTTON_SAMPLE_MS) {
      lastSample_ = now;
      if (pressedRaw == cand_) { if (cnt_ < 255) cnt_++; } else { cand_ = pressedRaw; cnt_ = 1; }
      if (cnt_ >= BUTTON_CONFIRM_N && cand_ != stable_) {
        stable_ = cand_;
        return onChange(now);
      }
    }
    return onTick(now);
  }

  bool pressed() const { return stable_; }
  bool ignoring() const { return st_ == WAIT_REL; }                 // 起動後・押されっぱなしのあとの「離されるまで無視」
  bool armed() const { return st_ == ARMED_; }                      // LED を速く点滅させる間（10〜13 秒）
  uint32_t heldMs(uint32_t now) const { return (st_ == DOWN || st_ == ARMED_ || st_ == EXPIRED_) ? now - pressAt_ : 0; }

 private:
  enum St : uint8_t { WAIT_REL, IDLE, DOWN, ARMED_, EXPIRED_, STUCK_ };
  Event onChange(uint32_t now) {
    if (stable_) {                       // 押された
      if (st_ == IDLE) { st_ = DOWN; pressAt_ = now; }
      else if (st_ == WAIT_REL) relSince_ = 0;
      return NONE;
    }
    // 離された
    uint32_t held = now - pressAt_;
    St was = st_;
    if (was == WAIT_REL) { relSince_ = now; return NONE; }
    if (was == STUCK_) { st_ = WAIT_REL; relSince_ = now; return NONE; }   // 離されたあと、もう一度 1 秒離れているのを見る
    if (held > BUTTON_STUCK_MS) { st_ = WAIT_REL; relSince_ = now; return STUCK; }   // 判定の前に離された場合
    st_ = IDLE;
    if (held < BUTTON_SHORT_MIN_MS) return NONE;
    if (held <= BUTTON_SHORT_MAX_MS) return SHORT;
    if (held < BUTTON_LONG_MS) return NONE;
    if (held <= BUTTON_LONG_MS + BUTTON_ARM_WINDOW_MS) return LONG;
    return EXPIRED;
  }
  Event onTick(uint32_t now) {
    if (st_ == WAIT_REL) {
      if (!stable_ && relSince_ && (int32_t)(now - relSince_) >= (int32_t)BUTTON_BOOT_RELEASE_MS) st_ = IDLE;
      else if (stable_) relSince_ = 0;
      else if (!relSince_) relSince_ = now;
      return NONE;
    }
    if (!stable_) return NONE;
    uint32_t held = now - pressAt_;
    if (st_ == DOWN && held >= BUTTON_LONG_MS) { st_ = ARMED_; return ARMED; }
    if (st_ == ARMED_ && held >= BUTTON_LONG_MS + BUTTON_ARM_WINDOW_MS) st_ = EXPIRED_;
    if ((st_ == ARMED_ || st_ == EXPIRED_) && held > BUTTON_STUCK_MS) { st_ = STUCK_; return STUCK; }
    return NONE;
  }
  bool started_ = false, stable_ = true, cand_ = true;   // 起動直後は「押されている」と仮定して、離されるのを待つ
  uint8_t cnt_ = 0;
  St st_ = WAIT_REL;
  uint32_t lastSample_ = 0, relSince_ = 0, pressAt_ = 0;
};
