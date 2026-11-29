#pragma once
// STA → 失敗したら AP（SPEC 6.5）。mDNS は roast.local、AP 時は roast.local / roast だけに答える DNS。
#include <Arduino.h>
#include <WiFi.h>
#include <WiFiUdp.h>
#include "../Settings.h"
#include "StaRetry.h"
#include "WifiTrial.h"
#include "ApPolicy.h"
#include "../Snapshot.h"
#include "../EventLog.h"

class WifiManager {
 public:
  void begin(Settings& s, const uint8_t mac6[6]);
  void loop(uint32_t nowMs, int wsClients);          // 毎ループ
  const char* mode() const;                           // "sta" | "ap" | "ap_sta"
  String ip() const;
  int rssi() const;
  bool staConnected() const { return WiFi.status() == WL_CONNECTED; }
  String apSsid() const { return apSsid_; }
  String apPass() const { return apPass_; }
  String host() const { return hostSnap_.get(); }   // AsyncTCP のタスクからも呼ばれるので、スナップショットを返す（B5）
  bool ledSlowBlink() const { return p_.state == ApPolicy::AP; }
  bool ledFastBlink() const { return p_.state == ApPolicy::CONNECTING; }
  bool ledSolid() const { return p_.state == ApPolicy::STA && staConnected(); }
  bool apActive() const { return p_.apAlso; }          // 機器自身の Wi-Fi（AP）が出ているか（"ap" と "ap_sta"）
  // Improv や /wifi で受け取った Wi-Fi に、ノンブロッキングで「試しに」つなぐ。pollProvision: 0=待ち 1=成功 -1=失敗
  // 保存は呼び出し側が、成功（1）のときだけ行う（間違えたパスワードで今の設定を壊さない）
  void beginProvision(const String& ssid, const String& pass, uint32_t now);
  int pollProvision(uint32_t now);
  bool provBusy() const { return prov_; }
  TrialErr provErr() const { return trial_.err(); }
  void setBusyRoasting(bool b) { busy_ = b; }         // F6: 焙煎中は AP に切り替えない。app から WS で知らせる仕組みはまだ無いので、
                                                      //     今は「WS のクライアントがいる間は忙しい」（busy(wsClients)）で代用している
  bool busy(int wsClients) const { return busy_ || wsClients > 0; }

  // 初期設定モード（AP）。ボタン長押しで入る。保存してある Wi-Fi は消さない。10 分何もされなければ前の Wi-Fi に戻る（SOFT_V3 7.4）
  void enterSetup(uint32_t now, uint8_t why);          // why: 1=ボタン 2=Wi-Fi 未設定で起動
  bool setupActive() const { return setup_.active(); }
  void touchSetup(uint32_t now) { setup_.touch(now); }
  // /api/wifi を受け付けてよいか。AP のとき（初期設定モード含む）、または STA のときの「ボタンを押した後の窓」。
  // AP を併用している間（ap_sta）は受け付けない（F7-3）
  bool configAllowed(bool windowOpen) const { return p_.state == ApPolicy::AP || (!p_.apAlso && windowOpen); }
  void applyHost(const String& host);                  // 機器名を今すぐ変える（mDNS を張り直す）
  bool takeDisc(int& reason) { if (!discNew_) return false; reason = lastDisc_; discNew_ = false; return true; }
  int lastDisc() const { return lastDisc_; }
  void setEventHook(EventHookFn f) { hook_ = f; }
 private:
  ApPolicy p_;
  void startAp(bool alsoSta);
  void stopAp();
  void startMdns();
  void pollDns();
  void ev(uint8_t code, uint16_t arg) { if (hook_) hook_(code, arg); }
  Settings* s_ = nullptr;
  String apSsid_, apPass_, host_;
  uint32_t t0_ = 0, lostSince_ = 0;
  bool busy_ = false, mdns_ = false;
  StrSnapshot hostSnap_;
  StaRetry retry_;
  bool prov_ = false; String provSsid_;
  WifiTrial trial_;
  SetupTimer setup_;
  volatile int lastDisc_ = 0; volatile bool discNew_ = false;   // WiFi のイベントタスクから書く
  EventHookFn hook_ = nullptr;
  WiFiUDP dns_;
  bool dnsOn_ = false;
};
