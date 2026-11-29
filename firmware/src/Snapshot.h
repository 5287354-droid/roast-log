#pragma once
// loop() のタスクが作り、AsyncTCP のタスク（/api/diag・/api/prov など）が読む文字列の受け渡し（B5）。
// 書く側は完成した文字列を 1 回で差し替え、読む側はミューテックスの中でコピーを取る。版番号で「新しくなったか」も分かる。
// ESP32 では FreeRTOS のミューテックス、native テストでは std::mutex。
#ifdef NATIVE_TEST
#include <mutex>
#include <string>
class StrSnapshot {
 public:
  using Str = std::string;
  void set(const Str& s) { std::lock_guard<std::mutex> g(m_); v_ = s; ver_++; }
  Str get() const { std::lock_guard<std::mutex> g(m_); return v_; }
  uint32_t version() const { std::lock_guard<std::mutex> g(m_); return ver_; }
 private:
  mutable std::mutex m_; Str v_; uint32_t ver_ = 0;
};
#else
#include <Arduino.h>
#include <freertos/FreeRTOS.h>
#include <freertos/semphr.h>
class StrSnapshot {
 public:
  StrSnapshot() { mx_ = xSemaphoreCreateMutexStatic(&buf_); }   // 静的に作る（グローバル変数の初期化時でも安全）
  void set(const String& s) {
    String c = s;   // コピーはロックの外で済ませる
    if (xSemaphoreTake(mx_, portMAX_DELAY) == pdTRUE) { v_ = c; ver_++; xSemaphoreGive(mx_); }
  }
  String get() const {
    String c;
    if (xSemaphoreTake(mx_, pdMS_TO_TICKS(100)) == pdTRUE) { c = v_; xSemaphoreGive(mx_); }
    return c;
  }
  uint32_t version() const { return ver_; }
 private:
  StaticSemaphore_t buf_; SemaphoreHandle_t mx_; String v_; volatile uint32_t ver_ = 0;
};
#endif
