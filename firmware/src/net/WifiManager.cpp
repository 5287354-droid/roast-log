#include "WifiManager.h"
#include <ESPmDNS.h>
#include "DnsReply.h"
#include "../../include/config.h"

void WifiManager::begin(Settings& s, const uint8_t mac[6]) {
  s_ = &s;
  host_ = s.host();
  char b[24]; snprintf(b, sizeof b, "RoastLog-%02X%02X", mac[4], mac[5]);
  apSsid_ = b; apPass_ = s.apPass();
  WiFi.persistent(false);
  WiFi.setHostname(host_.c_str());
  // 切断の理由は WiFi のイベントタスクから来る。ここでは覚えるだけで、記録は loop() 側（main.cpp）が takeDisc() で拾う
  WiFi.onEvent([this](arduino_event_id_t, arduino_event_info_t info) { lastDisc_ = info.wifi_sta_disconnected.reason; discNew_ = true; }, ARDUINO_EVENT_WIFI_STA_DISCONNECTED);
  String ssid = s.wifiSsid();
  if (ssid.length() == 0) { startAp(false); setup_.enter(millis()); ev(EV_SETUP_ENTER, 2); return; }
  WiFi.mode(WIFI_STA);
  WiFi.setAutoReconnect(true);
  WiFi.begin(ssid.c_str(), s.wifiPass().c_str());
  state_ = CONNECTING; t0_ = millis();
}

void WifiManager::startAp(bool alsoSta) {
  // /api/scan のため STA も有効にしておく（AP だけだとスキャンできない）
  WiFi.mode(WIFI_AP_STA);
  WiFi.softAP(apSsid_.c_str(), apPass_.c_str());   // 192.168.4.1（WPA2）
  apAlso_ = true;
  if (!alsoSta) { WiFi.disconnect(false); state_ = AP; }
  if (!dnsOn_) { dns_.begin(53); dnsOn_ = true; }
  startMdns();
  retry_.armAt(millis());   // 保存済みの Wi-Fi があれば、あとでつなぎ直す
}

void WifiManager::startMdns() {
  if (mdns_) return;
  if (MDNS.begin(host_.c_str())) { MDNS.addService("http", "tcp", 80); mdns_ = true; }
}

void WifiManager::pollDns() {
  if (!dnsOn_) return;
  int n = dns_.parsePacket();
  if (n <= 0) return;
  uint8_t q[256], out[300];
  if (n > (int)sizeof q) { while (dns_.available()) dns_.read(); return; }
  int r = dns_.read(q, sizeof q);
  const uint8_t ip[4] = {192, 168, 4, 1};
  size_t m = dnsBuildReply(q, (size_t)r, host_.c_str(), ip, out, sizeof out);
  if (m) { dns_.beginPacket(dns_.remoteIP(), dns_.remotePort()); dns_.write(out, m); dns_.endPacket(); }
}

void WifiManager::beginProvision(const String& ssid, const String& pass, uint32_t now) {
  WiFi.mode(apAlso_ ? WIFI_AP_STA : WIFI_STA);
  lastDisc_ = 0;
  provSsid_ = ssid;
  WiFi.begin(ssid.c_str(), pass.c_str());
  trial_.begin(now);
  prov_ = true;
}

int WifiManager::pollProvision(uint32_t now) {
  if (!prov_) return -1;
  // 今つながっている別の Wi-Fi を「成功」と見まちがえないよう、試している SSID と同じかも見る
  bool conn = WiFi.status() == WL_CONNECTED && WiFi.SSID() == provSsid_;
  WifiTrial::Phase ph = trial_.step(now, conn, lastDisc_);
  if (ph == WifiTrial::TRYING) return 0;
  prov_ = false;
  if (ph == WifiTrial::OK) {
    bool wasSetup = setup_.active();
    state_ = STA; lostSince_ = 0; startMdns();
    if (wasSetup) { setup_.leave(); ev(EV_SETUP_EXIT, 2); }
    if (apAlso_) apOffAt_ = now + SETUP_KEEP_AP_AFTER_SAVE_MS;    // 結果の画面を取りこぼさないよう、AP をしばらく残す
    return 1;
  }
  WiFi.disconnect(false);
  String ssid = s_->wifiSsid();                    // 失敗したら、前の設定に戻す
  if (state_ == STA && ssid.length()) WiFi.begin(ssid.c_str(), s_->wifiPass().c_str());
  return -1;
}

void WifiManager::enterSetup(uint32_t now, uint8_t why) {
  setup_.enter(now);
  ev(EV_SETUP_ENTER, why);
  prov_ = false;
  startAp(false);          // 保存してある Wi-Fi はそのまま（消さない）。STA を切って AP だけにする
}

void WifiManager::applyHost(const String& host) {
  if (host == host_) return;
  host_ = host;
  WiFi.setHostname(host_.c_str());
  if (mdns_) { MDNS.end(); mdns_ = false; }
  startMdns();
}

void WifiManager::stopAp() {
  WiFi.softAPdisconnect(true);
  WiFi.mode(WIFI_STA);
  apAlso_ = false;
  if (dnsOn_) { dns_.stop(); dnsOn_ = false; }
  ev(EV_SETUP_EXIT, 3);
}

void WifiManager::loop(uint32_t now, int wsClients) {
  pollDns();
  if (apOffAt_ && (int32_t)(now - apOffAt_) >= 0 && !busy(wsClients)) { apOffAt_ = 0; if (state_ == STA && apAlso_) stopAp(); }
  if (prov_) return;   // 試しにつなぐ間は、状態の遷移を止める
  if (setup_.active() && state_ == AP) {
    if (wsClients > 0) setup_.touch(now);
    if (setup_.expired(now)) {   // 10 分何もされなかった: 前の Wi-Fi に戻る
      setup_.leave();
      ev(EV_SETUP_EXIT, 1);
      String ssid = s_->wifiSsid();
      if (ssid.length()) { WiFi.begin(ssid.c_str(), s_->wifiPass().c_str()); state_ = CONNECTING; t0_ = now; }
    }
  }
  if (state_ == CONNECTING) {
    if (WiFi.status() == WL_CONNECTED) { state_ = STA; lostSince_ = 0; startMdns(); }
    else if (now - t0_ > STA_CONNECT_TIMEOUT_MS) startAp(false);   // 20 秒で AP へ
  } else if (state_ == AP) {
    // 保存済みの Wi-Fi がある AP は、1 分ごとに STA をつなぎ直す（クライアントがいないときだけ。初期設定モードの間はしない）
    if (retry_.trying()) {
      if (WiFi.status() == WL_CONNECTED) { retry_.finished(now); state_ = STA; lostSince_ = 0; startMdns(); }   // AP は残る（"ap_sta"）
      else if (retry_.timedOut(now)) { WiFi.disconnect(false); retry_.finished(now); }
    } else if (!setup_.active() && retry_.shouldStart(now, s_->wifiSsid().length() > 0, wsClients, busy(wsClients))) {
      WiFi.begin(s_->wifiSsid().c_str(), s_->wifiPass().c_str());
      retry_.started(now);
    }
  } else if (state_ == STA) {
    if (WiFi.status() != WL_CONNECTED) {
      if (!lostSince_) lostSince_ = now ? now : 1;
      // 30 秒切れたままでクライアント 0（焙煎中でない）なら AP を併用（焙煎中でも STA は再試行し続ける）
      if (!apAlso_ && now - lostSince_ > AP_FALLBACK_NO_CLIENT_MS && !busy(wsClients)) startAp(true);
    } else lostSince_ = 0;
  }
}

const char* WifiManager::mode() const {
  if (state_ == AP) return "ap";
  return apAlso_ ? "ap_sta" : "sta";
}
String WifiManager::ip() const {
  if (state_ == STA && staConnected()) return WiFi.localIP().toString();
  return WiFi.softAPIP().toString();
}
int WifiManager::rssi() const { return (state_ == STA && staConnected()) ? WiFi.RSSI() : 0; }
