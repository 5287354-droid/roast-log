#pragma once
// HTTP: / (LittleFS の index.html.gz)、/api/info、/wifi、/api/scan、POST /api/wifi（SPEC 6.5）
#include <Arduino.h>
#include <ESPAsyncWebServer.h>
#include "WsProtocol.h"
#include "WifiManager.h"
#include <functional>
#include "../Settings.h"
#include "HostGuard.h"
#include "WifiTrial.h"
#include "../Snapshot.h"
#include "../../include/config.h"

class WebServer {
 public:
  explicit WebServer(uint16_t port = 80) : server_(port) {}
  void begin(const DeviceInfo& di, WifiManager& wifi, Settings& settings);
  AsyncWebServer& raw() { return server_; }
  bool restartRequested(uint32_t now) { return restartAt_ && (int32_t)(now - restartAt_) >= 0; }
  // STA のとき、機器のボタンを短く押してから WIFI_WINDOW_MS のあいだだけ POST /api/wifi を受け付ける（SPEC 9.6）
  void openWifiWindow(uint32_t now) { wifiUntil_ = now + WIFI_WINDOW_MS; if (!wifiUntil_) wifiUntil_ = 1; }
  bool wifiWindowOpen(uint32_t now) const { return wifiUntil_ && (int32_t)(now - wifiUntil_) < 0; }
  bool wifiAccepting(uint32_t now) const;     // AP のとき、または（AP を併用していない）STA で窓が開いている。ap_sta は受け付けない（F7-3）
  // 毎ループ（loop() から）。/wifi の「試しにつなぐ → つながったときだけ保存」を進める
  void loop(uint32_t now);
  void setDiagProvider(std::function<String()> f) { diagFn_ = f; }   // GET /api/diag の本文（main.cpp が作る）
  void setEventHook(EventHookFn f) { hook_ = f; }
 private:
  bool guardHost(AsyncWebServerRequest* req);    // Host が許可リスト外なら 403 を返して false
  bool guardOrigin(AsyncWebServerRequest* req);  // Origin があって許可外なら 403 を返して false（Origin が無いのは通す）
  void ev(uint8_t code, uint16_t arg) { if (hook_) hook_(code, arg); }
  String provJson(uint8_t r);                           // loop() 側だけで呼ぶ（resIp_ などを読む）
  void sendBadHost(AsyncWebServerRequest* req);  // 403。ブラウザで見て分かる日本語の HTML（B2）
  String etag();
  bool wifiGate(AsyncWebServerRequest* req);
  AsyncWebServer server_;
  DeviceInfo di_;
  WifiManager* wifi_ = nullptr;
  Settings* settings_ = nullptr;
  String etag_;
  uint32_t restartAt_ = 0;
  uint32_t wifiUntil_ = 0;
  std::function<String()> diagFn_;
  EventHookFn hook_ = nullptr;
  // /wifi の試しにつなぐ。受け取った値は、つながったときだけ NVS に保存する
  String pSsid_, pPass_, pApPass_, pHost_;
  bool pHasAp_ = false, pHasHost_ = false;
  volatile bool starting_ = false;         // 応答を返したあと、loop() が試しを始める
  uint32_t startAt_ = 0;
  bool trying_ = false;
  volatile uint8_t res_ = 0;               // 0=なし 1=試し中 2=成功 3=失敗（/api/prov）
  TrialErr resErr_ = TE_NONE;
  String resIp_, resHost_;
  StrSnapshot provSnap_;                   // 成功・失敗の結果の JSON。loop() が作り、/api/prov が読む（B5）
};
