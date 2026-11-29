#pragma once
// NVS（Preferences）への保存（SPEC 6.7）。キー: wifi.ssid wifi.pass ap.pass host mains avg rev ch{0..2}.en/role/name/color/off
#include <Arduino.h>
#include <Preferences.h>
#include "CfgModel.h"
#include "EventLog.h"

class Settings {
 public:
  void begin();
  void loadConfig(DeviceConfig& c);
  bool saveConfig(const DeviceConfig& c);   // 1 つでも書けなければ false
  bool hasConfig() { return p_.isKey("rev"); }   // 一度でも保存したことがあるか（初回起動の判定）
  String wifiSsid() { return p_.getString("wifi.ssid", ""); }
  String wifiPass() { return p_.getString("wifi.pass", ""); }
  // 保存できなければ false（出来事の記録に NVS_FAIL を残すのは呼び出し側）。パスワードが空のときは 0 バイトなので、キーがあるかで見る
  bool setWifi(const String& ssid, const String& pass) { bool a = p_.putString("wifi.ssid", ssid) > 0; p_.putString("wifi.pass", pass); return a && p_.isKey("wifi.pass"); }
  void clearWifi() { p_.remove("wifi.ssid"); p_.remove("wifi.pass"); }
  String apPass();                 // 無ければ 8 桁を作って保存
  bool setApPass(const String& s) { return p_.putString("ap.pass", s) > 0; }
  String host() { return p_.getString("host", DEFAULT_HOSTNAME_STR); }
  bool setHost(const String& s) { return p_.putString("host", s) > 0; }
  // 起動の通し番号（起動のたびに +1）と、出来事の記録（blob 1 つ）
  uint32_t bumpBootCount() { uint32_t n = p_.getUInt("boots", 0) + 1; p_.putUInt("boots", n); return n; }
  bool loadEvents(EventLog& log) { uint8_t b[EventLog::BLOB_BYTES]; size_t n = p_.getBytes("evlog", b, sizeof b); return n == sizeof b && log.load(b, n); }
  bool saveEventsBlob(const uint8_t* b, size_t n) { return p_.putBytes("evlog", b, n) == n; }
 private:
  static constexpr const char* DEFAULT_HOSTNAME_STR = "roast";
  Preferences p_;
};
