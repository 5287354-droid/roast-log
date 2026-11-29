#pragma once
// WifiManager の「いまの状態」と「機器自身の Wi-Fi（AP）をいつ止めるか」だけを切り出したもの（B1）。
// Arduino に依存しない（native テスト対象）。Wi-Fi への実際の操作は WifiManager が行い、ここは判断だけ。
#include <stdint.h>
#include "../../include/config.h"

struct ApPolicy {
  enum State : uint8_t { CONNECTING, STA, AP };
  State state = CONNECTING;
  bool apAlso = false;       // AP が出ている（"ap" と "ap_sta"）
  uint32_t apOffAt = 0;      // 0 でなければ「この時刻を過ぎて STA になっていたら AP を止める」（STA になるまで消えない）

  // AP を立ち上げた。alsoSta=false なら AP だけ（state=AP）。前の「止める予定」は取り消す
  void apStarted(bool alsoSta) { apAlso = true; apOffAt = 0; if (!alsoSta) state = AP; }
  // 初期設定モードが 10 分何もされず、前の Wi-Fi に戻る（B1）。STA になったら AP を止めるよう予約する
  void setupExpired(uint32_t now, bool hasSavedWifi) {
    if (apAlso) apOffAt = now ? now : 1;
    if (hasSavedWifi) state = CONNECTING;
  }
  // 試しにつなぐのが成功した。結果の画面を見せるため、AP をしばらく残す
  void provOk(uint32_t now) { state = STA; if (apAlso) apOffAt = now + SETUP_KEEP_AP_AFTER_SAVE_MS; }
  // 起動時や CONNECTING から STA になった。apOffAt があれば、そのまま効く（B1: CONNECTING→STA でも AP を見る）
  void staUp() { state = STA; }
  // 毎ループ。AP を止めてよければ true（呼び出し側が stopAp() して stopped() を呼ぶ）
  bool shouldStopAp(uint32_t now, bool busy) {
    if (!apOffAt || (int32_t)(now - apOffAt) < 0 || busy) return false;
    if (state != STA) return false;                  // STA になるまで予約を保つ
    apOffAt = 0;
    return apAlso;
  }
  void stopped() { apAlso = false; apOffAt = 0; }
  const char* mode() const { return state == AP ? "ap" : (apAlso ? "ap_sta" : "sta"); }
};
