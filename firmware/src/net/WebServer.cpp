#include "WebServer.h"
#include <LittleFS.h>
#include <ArduinoJson.h>
#include "wifi_page.h"
#include "../../include/config.h"

static const size_t WIFI_BODY_MAX = 1024;
struct WifiBody { bool sent; uint16_t len; char buf[WIFI_BODY_MAX + 1]; };

static String jsonStr(const String& s) {
  String o = "\"";
  for (size_t i = 0; i < s.length(); i++) {
    unsigned char c = (unsigned char)s[i];
    if (c == '"' || c == '\\') { o += '\\'; o += (char)c; }
    else if (c < 0x20) { char b[8]; snprintf(b, sizeof b, "\\u%04x", c); o += b; }
    else o += (char)c;
  }
  return o + "\"";
}

// gz ファイルの内容から ETag を作る（FW_BUILD + FNV-1a）
String WebServer::etag() {
  File f = LittleFS.open("/index.html.gz", "r");
  if (!f) return "";
  uint32_t h = 2166136261u; uint8_t buf[256]; size_t n;
  while ((n = f.read(buf, sizeof buf)) > 0) for (size_t i = 0; i < n; i++) { h ^= buf[i]; h *= 16777619u; }
  char b[48]; snprintf(b, sizeof b, "\"%s-%08x\"", FW_BUILD, (unsigned)h);
  return b;
}

bool WebServer::wifiAccepting(uint32_t now) const { return wifi_->configAllowed(wifiWindowOpen(now)); }

static void sendErr(AsyncWebServerRequest* req, int code, const char* err) {
  req->send(code, "application/json", String("{\"ok\":false,\"err\":\"") + err + "\"}");
}

// 許可リストにない Host（ルーターの DNS 名 roast.lan など）で開かれたとき。ブラウザで見て分かる日本語のページを返す（B2）。
// 要求の Host は書き出さない（HTML に混ぜない）。リンクは機器自身が知っている IP と機器名だけ
void WebServer::sendBadHost(AsyncWebServerRequest* req) {
  String ip = wifi_->ip(), host = wifi_->host() + ".local";
  String b = "<!doctype html><html lang=\"ja\"><head><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width,initial-scale=1\"><title>このアドレスでは使えません</title>"
             "<style>body{margin:0;background:#111;color:#f4f4f4;font:16px/1.7 -apple-system,\"Hiragino Sans\",\"Noto Sans JP\",sans-serif}main{max-width:30rem;margin:0 auto;padding:1rem}"
             "h1{font-size:1.25rem;border-bottom:3px solid #c2410c;padding-bottom:.4rem}a{color:#fbbf24;font-weight:700}</style></head><body><main>"
             "<h1>このアドレスでは使えません</h1>"
             "<p>このアドレスでは使えません。<a href=\"http://" + host + "/\">http://" + host + "</a> か <a href=\"http://" + ip + "/\">http://" + ip + "</a> で開いてください。</p>"
             "<p>（安全のため、機器は自分の名前と IP アドレスで開いたときだけ動きます。ルーターが付けた名前 roast.lan などでは開けません。）</p>"
             "</main></body></html>";
  AsyncWebServerResponse* r = req->beginResponse(403, "text/html; charset=utf-8", b);
  r->addHeader("Cache-Control", "no-store");
  req->send(r);
}

// Host の許可リスト（DNS リバインディング対策、SOFT_V3 8.3-1）。機器の今の IP、<host>.local、<host>、192.168.4.1
bool WebServer::guardHost(AsyncWebServerRequest* req) {
  String h = req->hasHeader("Host") ? req->header("Host") : String("");
  if (hostguard::hostAllowed(h.c_str(), wifi_->ip().c_str(), wifi_->host().c_str())) return true;
  sendBadHost(req);
  return false;
}
bool WebServer::guardOrigin(AsyncWebServerRequest* req) {
  if (!req->hasHeader("Origin")) return true;
  if (hostguard::originAllowed(req->header("Origin").c_str(), wifi_->ip().c_str(), wifi_->host().c_str())) return true;
  sendErr(req, 403, "bad_origin");
  return false;
}

// /api/wifi の門前払い。応答を返したら true
bool WebServer::wifiGate(AsyncWebServerRequest* req) {
  if (!guardHost(req)) return true;
  if (!wifiAccepting(millis())) { sendErr(req, 403, "closed"); return true; }   // AP のとき、または STA で機器のボタンを押してから 60 秒だけ。ap_sta は不可
  String ct = req->contentType(); ct.toLowerCase();
  if (ct != "application/json") { sendErr(req, 415, "need_json"); return true; }
  if (!guardOrigin(req)) return true;   // 他のサイトのページからの送信を断る（Origin が無い curl などは通す）
  return false;
}

String WebServer::provJson(uint8_t r) {
  static const char* n[] = {"idle", "trying", "ok", "fail"};
  String j = String("{\"state\":\"") + n[r] + "\"";
  if (r == 3) j += String(",\"err\":\"") + trialErrName(resErr_) + "\"";
  if (r == 2) j += ",\"ip\":" + jsonStr(resIp_) + ",\"host\":" + jsonStr(resHost_ + ".local");
  return j + "}";
}

void WebServer::loop(uint32_t now) {
  if (starting_ && (int32_t)(now - startAt_) >= 0) {   // 応答を返したあと。STA を試すと AP のチャンネルが変わって、スマホとの接続が切れることがある
    starting_ = false;
    wifi_->beginProvision(pSsid_, pPass_, now);
    trying_ = true;
  }
  if (trying_) {
    int r = wifi_->pollProvision(now);
    if (r == 1) {
      trying_ = false;
      bool ok = settings_->setWifi(pSsid_, pPass_);
      if (pHasAp_) ok &= settings_->setApPass(pApPass_);   // AP のパスワードは次の起動から
      if (pHasHost_) { ok &= settings_->setHost(pHost_); wifi_->applyHost(pHost_); }
      if (!ok) ev(EV_NVS_FAIL, 2);
      resIp_ = wifi_->ip(); resHost_ = wifi_->host(); wifiUntil_ = 0;
      ev(EV_WIFI_SAVE, 0);
      provSnap_.set(provJson(2)); res_ = 2;   // 先に中身を差し替えてから状態を変える
      pPass_ = ""; pApPass_ = "";
    } else if (r < 0) {
      trying_ = false; resErr_ = wifi_->provErr(); provSnap_.set(provJson(3)); res_ = 3;
      ev(EV_WIFI_SAVE, resErr_);   // 前の設定は残す（保存していない）
      pPass_ = ""; pApPass_ = "";
    }
  }
}

void WebServer::begin(const DeviceInfo& di, WifiManager& wifi, Settings& settings) {
  di_ = di; wifi_ = &wifi; settings_ = &settings;
  LittleFS.begin(true);
  etag_ = etag();

  // すべての /api/* と /ws は、Host が許可リストにあるときだけ（DNS リバインディング対策）。/ws は Origin が付いていれば許可リストも見る
  server_.addMiddleware([this](AsyncWebServerRequest* req, ArMiddlewareNext next) {
    const String& u = req->url();
    bool ws = u == "/ws";
    if (u.startsWith("/api/") || ws) {
      if (!guardHost(req)) return;
      if (ws && !guardOrigin(req)) return;
      wifi_->touchSetup(millis());   // 初期設定モードの 10 分の見張り（許可された要求だけ数える）
    } else if (u == "/wifi") wifi_->touchSetup(millis());
    next();
  });

  server_.on("/", HTTP_GET, [this](AsyncWebServerRequest* req) {
    if (etag_.length() == 0) { req->redirect("/wifi"); return; }   // アプリ（LittleFS）が無ければ /wifi へ
    if (req->hasHeader("If-None-Match") && req->header("If-None-Match") == etag_) { req->send(304); return; }
    // "/index.html" は無く "/index.html.gz" だけがあるので、ライブラリが gzip ヘッダを付けて返す
    AsyncWebServerResponse* r = req->beginResponse(LittleFS, "/index.html", "text/html; charset=utf-8");
    r->addHeader("Cache-Control", "no-cache");
    r->addHeader("ETag", etag_);
    req->send(r);
  });

  server_.on("/api/info", HTTP_GET, [this](AsyncWebServerRequest* req) {
    String host = req->hasHeader("Host") ? req->header("Host") : String("");
    String j = String("{\"proto\":1,\"fw\":") + jsonStr(di_.fw) + ",\"model\":" + jsonStr(di_.model) + ",\"amp\":" + jsonStr(di_.amp) +
               ",\"id\":" + jsonStr(di_.id) + ",\"bootId\":" + jsonStr(di_.bootId) + ",\"mode\":" + jsonStr(wifi_->mode()) +
               ",\"ip\":" + jsonStr(wifi_->ip()) + ",\"host\":" + jsonStr(host) + ",\"ota\":false}";   // /update は無い（SPEC 9.6）
    AsyncWebServerResponse* r = req->beginResponse(200, "application/json; charset=utf-8", j);
    r->addHeader("Cache-Control", "no-store");
    // CORS ヘッダは付けない（アプリは同じ機器から配られるので同一オリジンで足りる）
    req->send(r);
  });

  server_.on("/api/diag", HTTP_GET, [this](AsyncWebServerRequest* req) {
    AsyncWebServerResponse* r = req->beginResponse(200, "application/json; charset=utf-8", diagFn_ ? diagFn_() : String("{}"));
    r->addHeader("Cache-Control", "no-store");
    req->send(r);
  });

  // 試しにつなぐ状態（/wifi のページが 1 秒ごとに見る）
  server_.on("/api/prov", HTTP_GET, [this](AsyncWebServerRequest* req) {
    // 結果（ok / fail）は loop() が作ったスナップショット。それ以外は文字列を触らない
    uint8_t st = res_;
    String body = st >= 2 ? provSnap_.get() : String(st == 1 ? "{\"state\":\"trying\"}" : "{\"state\":\"idle\"}");
    AsyncWebServerResponse* r = req->beginResponse(200, "application/json; charset=utf-8", body);
    r->addHeader("Cache-Control", "no-store");
    req->send(r);
  });

  server_.on("/wifi", HTTP_GET, [](AsyncWebServerRequest* req) { req->send(200, "text/html; charset=utf-8", WIFI_PAGE); });

  server_.on("/api/scan", HTTP_GET, [](AsyncWebServerRequest* req) {
    int n = WiFi.scanComplete();
    String j;
    if (n == WIFI_SCAN_FAILED) { WiFi.scanNetworks(true); j = "{\"scanning\":true,\"networks\":[]}"; }
    else if (n == WIFI_SCAN_RUNNING) j = "{\"scanning\":true,\"networks\":[]}";
    else {
      j = "{\"scanning\":false,\"networks\":[";
      bool first = true;
      for (int i = 0; i < n; i++) {
        String s = WiFi.SSID(i); if (s.length() == 0) continue;
        if (!first) j += ',';
        first = false;
        j += "{\"ssid\":" + jsonStr(s) + ",\"rssi\":" + String(WiFi.RSSI(i)) + ",\"open\":" + (WiFi.encryptionType(i) == WIFI_AUTH_OPEN ? "true" : "false") + "}";
      }
      j += "]}";
      WiFi.scanDelete();
    }
    req->send(200, "application/json; charset=utf-8", j);
  });

  // POST /api/wifi（SPEC 9.6 / 9.9）: AP のとき（STA ではボタンを押してから 60 秒だけ。ap_sta は不可）、JSON のみ、Host と Origin が許可リストにあること。
  // 応答はここで 1 回だけ返す。本文は 1KB まで。長さ（total）は最初のチャンクで見て、大きければ 413 を 1 回だけ返す
  server_.on("/api/wifi", HTTP_POST,
    [this](AsyncWebServerRequest* req) {
      WifiBody* wb = (WifiBody*)req->_tempObject;
      if (wb && wb->sent) return;                       // 本文のところで返事を済ませてある
      if (wifiGate(req)) return;                        // 本文が空のときもここで門前払いにする
      if (!wb || wb->len == 0) { sendErr(req, 400, "empty_body"); return; }
      JsonDocument d;
      if (deserializeJson(d, wb->buf, wb->len) || !d.is<JsonObject>() || !d["ssid"].is<const char*>()) { sendErr(req, 400, "bad_request"); return; }
      String ssid = d["ssid"].as<const char*>(), pass = d["pass"].is<const char*>() ? d["pass"].as<const char*>() : "";
      if (ssid.length() == 0 || ssid.length() > 32) { sendErr(req, 400, "bad_ssid"); return; }
      if (pass.length() != 0 && (pass.length() < 8 || pass.length() > 63)) { sendErr(req, 400, "bad_pass"); return; }   // WPA2 は 8〜63 文字（鍵なしの Wi-Fi は空）
      String apPass; bool hasAp = false;
      if (!d["apPass"].isNull()) {
        if (!d["apPass"].is<const char*>()) { sendErr(req, 400, "bad_ap_pass"); return; }
        apPass = d["apPass"].as<const char*>();
        if (apPass.length() < 8 || apPass.length() > 63) { sendErr(req, 400, "bad_ap_pass"); return; }
        hasAp = true;
      }
      String host; bool hasHost = false;
      if (!d["host"].isNull()) {
        if (!d["host"].is<const char*>()) { sendErr(req, 400, "bad_host"); return; }
        host = d["host"].as<const char*>(); host.toLowerCase();
        bool okh = host.length() > 0 && host.length() <= 32;
        for (size_t i = 0; i < host.length() && okh; i++) { char c = host[i]; okh = (c >= 'a' && c <= 'z') || (c >= '0' && c <= '9') || c == '-'; }
        if (!okh) { sendErr(req, 400, "bad_host"); return; }
        hasHost = true;
      }
      if (trying_ || starting_ || wifi_->provBusy()) { sendErr(req, 409, "busy"); return; }   // 試し中
      // つながるか試してから保存する（F9）。ここでは保存しない。応答を返してから loop() が試しを始める
      pSsid_ = ssid; pPass_ = pass; pApPass_ = apPass; pHost_ = host; pHasAp_ = hasAp; pHasHost_ = hasHost;
      res_ = 1; resErr_ = TE_NONE;
      startAt_ = millis() + 400; if (!startAt_) startAt_ = 1;
      starting_ = true;
      req->send(200, "application/json", "{\"ok\":true,\"state\":\"trying\"}");
    },
    nullptr,
    [this](AsyncWebServerRequest* req, uint8_t* data, size_t len, size_t index, size_t total) {
      WifiBody* wb = (WifiBody*)req->_tempObject;
      if (index == 0 && !wb) {
        wb = (WifiBody*)calloc(1, sizeof(WifiBody));   // リクエストが終わるとライブラリが free する
        if (!wb) { req->send(500, "application/json", "{\"ok\":false,\"err\":\"no_memory\"}"); return; }
        req->_tempObject = wb;
        if (wifiGate(req)) { wb->sent = true; return; }                                  // 閉じている・JSON でない・Origin が違う
        if (total > WIFI_BODY_MAX) { sendErr(req, 413, "too_large"); wb->sent = true; return; }   // 413 は先頭で 1 回だけ
      }
      if (!wb || wb->sent) return;
      if (wb->len + len > WIFI_BODY_MAX) { sendErr(req, 413, "too_large"); wb->sent = true; return; }
      memcpy(wb->buf + wb->len, data, len);
      wb->len += (uint16_t)len;
    });

  server_.onNotFound([](AsyncWebServerRequest* req) { req->send(404, "text/plain", "not found"); });
  server_.begin();
}
