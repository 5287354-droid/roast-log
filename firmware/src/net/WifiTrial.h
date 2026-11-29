#pragma once
// 「試しにつないで、つながったときだけ保存」の状態（F9）と、初期設定モードの 10 分の見張り（SOFT_V3 7.4）。
// Arduino に依存しない（native テスト対象）。
#include <stdint.h>
#include "../../include/config.h"

// 切断の理由コード（esp_wifi の wifi_err_reason_t）を、利用者に言える 3 つに分ける
enum TrialErr : uint8_t { TE_NONE = 0, TE_BAD_PASSWORD, TE_NOT_FOUND, TE_TIMEOUT };
inline const char* trialErrName(TrialErr e) {
  switch (e) { case TE_BAD_PASSWORD: return "bad_password"; case TE_NOT_FOUND: return "not_found"; case TE_TIMEOUT: return "timeout"; default: return ""; }
}
inline TrialErr classifyDisc(int reason) {
  switch (reason) {
    case 14: case 15: case 23: case 202: case 204: return TE_BAD_PASSWORD;   // 鍵の交換・認証の失敗。2（AUTH_EXPIRE）は「認証の時間切れ」で、電波が弱いだけでも出るので入れない（時間切れで判断する）
    case 201: return TE_NOT_FOUND;                                                                                                       // NO_AP_FOUND
    default: return TE_NONE;                                                                                                             // それ以外は決め手にならない（時間切れで判断）
  }
}

class WifiTrial {
 public:
  enum Phase : uint8_t { IDLE = 0, TRYING, OK, FAIL };
  void begin(uint32_t now) { phase_ = TRYING; at_ = now; err_ = TE_NONE; sawNotFound_ = false; }
  // 毎ループ。connected: STA がつながった。reason: 直近の切断理由（無ければ 0）
  Phase step(uint32_t now, bool connected, int reason) {
    if (phase_ != TRYING) return phase_;
    if (connected) { phase_ = OK; return phase_; }
    TrialErr e = classifyDisc(reason);
    if (e == TE_BAD_PASSWORD) { err_ = e; phase_ = FAIL; return phase_; }      // パスワード違いは待たずに確定
    if (e == TE_NOT_FOUND) sawNotFound_ = true;
    if ((int32_t)(now - at_) >= (int32_t)WIFI_TRIAL_TIMEOUT_MS) { err_ = sawNotFound_ ? TE_NOT_FOUND : TE_TIMEOUT; phase_ = FAIL; }
    return phase_;
  }
  void reset() { phase_ = IDLE; err_ = TE_NONE; }
  Phase phase() const { return phase_; }
  TrialErr err() const { return err_; }
  const char* phaseName() const { static const char* n[] = {"idle", "trying", "ok", "fail"}; return n[phase_]; }
 private:
  Phase phase_ = IDLE; uint32_t at_ = 0; TrialErr err_ = TE_NONE; bool sawNotFound_ = false;
};

// 初期設定モード（AP）の見張り。何かされたら touch、10 分何も無ければ expired
class SetupTimer {
 public:
  void enter(uint32_t now) { on_ = true; last_ = now; }
  void touch(uint32_t now) { if (on_) last_ = now; }
  void leave() { on_ = false; }
  bool active() const { return on_; }
  bool expired(uint32_t now) const { return on_ && (int32_t)(now - last_) >= (int32_t)SETUP_IDLE_MS; }
 private:
  bool on_ = false; uint32_t last_ = 0;
};
