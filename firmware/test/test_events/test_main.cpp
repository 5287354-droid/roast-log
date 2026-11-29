// 出来事の記録（SOFT_V3 7.1 の lastEvents）: 32 件の輪、同じ出来事のまとめ、NVS に書く頻度、保存と読み戻し
#include <unity.h>
#include <string.h>
#include <ArduinoJson.h>
#include "EventLog.h"

void test_ring_keeps_latest_32() {
  EventLog l;
  for (int i = 0; i < 50; i++) l.add(EV_WIFI_DISC, (uint16_t)(i + 1), 1, (uint32_t)i);   // 毎回ちがう値 = まとまらない
  TEST_ASSERT_EQUAL(32, l.size());
  TEST_ASSERT_EQUAL(19, l.at(0).arg);                                                    // 古い 18 件が落ちた
  TEST_ASSERT_EQUAL(50, l.at(31).arg);
}
void test_same_event_is_merged_into_count() {
  EventLog l;
  TEST_ASSERT_TRUE(l.add(EV_WIFI_DISC, 201, 3, 10));
  for (int i = 0; i < 100; i++) TEST_ASSERT_FALSE(l.add(EV_WIFI_DISC, 201, 3, 11 + i));
  TEST_ASSERT_EQUAL(1, l.size()); TEST_ASSERT_EQUAL(101, l.at(0).count); TEST_ASSERT_EQUAL(110, l.at(0).up);
  TEST_ASSERT_TRUE(l.add(EV_WIFI_DISC, 15, 3, 200));                                     // 値が違えば別の行
  TEST_ASSERT_TRUE(l.add(EV_WIFI_DISC, 201, 3, 201));                                    // 間に別のものが入れば別の行
  TEST_ASSERT_TRUE(l.add(EV_WIFI_DISC, 201, 4, 5));                                      // 起動が変われば別の行
  TEST_ASSERT_EQUAL(4, l.size());
}
void test_flush_rate_limits() {
  EventLog l;
  TEST_ASSERT_FALSE(l.shouldFlush(0));                                                   // 何も無ければ書かない
  l.add(EV_BOOT, 1, 1, 0);
  TEST_ASSERT_TRUE(l.shouldFlush(100));                                                  // 最初（起動の理由）はすぐ
  l.flushed(100);
  TEST_ASSERT_FALSE(l.shouldFlush(100000));
  l.add(EV_BTN_SHORT, 0, 1, 5);                                                          // 新しい行: 60 秒あける
  TEST_ASSERT_FALSE(l.shouldFlush(100 + EVENT_FLUSH_NEW_MS - 1));
  TEST_ASSERT_TRUE(l.shouldFlush(100 + EVENT_FLUSH_NEW_MS));
  l.flushed(100 + EVENT_FLUSH_NEW_MS);
  uint32_t t0 = 100 + EVENT_FLUSH_NEW_MS;
  for (int i = 0; i < 1000; i++) l.add(EV_BTN_SHORT, 0, 1, 70 + i);                      // 件数だけ増える: 10 分あける
  TEST_ASSERT_FALSE(l.shouldFlush(t0 + EVENT_FLUSH_NEW_MS + 1));
  TEST_ASSERT_FALSE(l.shouldFlush(t0 + EVENT_FLUSH_COUNT_MS - 1));
  TEST_ASSERT_TRUE(l.shouldFlush(t0 + EVENT_FLUSH_COUNT_MS));
  // 1 時間に同じ出来事が 1 万回起きても、書き込みは数回
  EventLog m; m.add(EV_BOOT, 1, 1, 0); m.flushed(0);
  int writes = 0;
  for (uint32_t t = 0; t < 3600000; t += 1000) { m.add(EV_WIFI_DISC, 201, 1, t / 1000); if (m.shouldFlush(t)) { m.flushed(t); writes++; } }
  TEST_ASSERT_TRUE_MESSAGE(writes <= 7, "1 時間の書き込み回数");
}
void test_serialize_roundtrip_and_corruption() {
  EventLog l;
  for (int i = 0; i < 40; i++) l.add(EV_NVS_FAIL, (uint16_t)(i % 3 + 1), 7, (uint32_t)i);
  l.add(EV_BTN_LONG, 0, 8, 99);
  uint8_t b[EventLog::BLOB_BYTES]; l.serialize(b);
  EventLog r; TEST_ASSERT_TRUE(r.load(b, sizeof b));
  TEST_ASSERT_EQUAL(l.size(), r.size());
  for (int i = 0; i < l.size(); i++) { TEST_ASSERT_EQUAL(l.at(i).code, r.at(i).code); TEST_ASSERT_EQUAL(l.at(i).arg, r.at(i).arg); TEST_ASSERT_EQUAL(l.at(i).boot, r.at(i).boot); TEST_ASSERT_EQUAL(l.at(i).count, r.at(i).count); }
  TEST_ASSERT_TRUE(r.add(EV_BOOT, 1, 9, 0));                                             // 読み戻したあとも続けて書ける
  TEST_ASSERT_EQUAL(32, r.size());
  EventLog bad; b[0] = 0; TEST_ASSERT_FALSE(bad.load(b, sizeof b)); TEST_ASSERT_EQUAL(0, bad.size());
  b[0] = 0xE1; b[2] = 99; TEST_ASSERT_FALSE(bad.load(b, sizeof b));
  TEST_ASSERT_FALSE(bad.load(b, 10));
  TEST_ASSERT_FALSE(r.dirty() == false);
}
void test_json() {
  EventLog l; l.add(EV_BOOT, 4, 12, 0); l.add(EV_BTN_STUCK, 0, 12, 33); l.add(EV_WIFI_DISC, 201, 12, 40); l.add(EV_WIFI_DISC, 201, 12, 50);
  JsonDocument d; TEST_ASSERT_FALSE(deserializeJson(d, l.toJson()));
  TEST_ASSERT_EQUAL(3, (int)d.size());
  TEST_ASSERT_EQUAL_STRING("boot", d[0]["ev"]); TEST_ASSERT_EQUAL(4, (int)d[0]["arg"]);
  TEST_ASSERT_EQUAL_STRING("btn_stuck", d[1]["ev"]);
  TEST_ASSERT_EQUAL_STRING("wifi_disc", d[2]["ev"]); TEST_ASSERT_EQUAL(2, (int)d[2]["count"]); TEST_ASSERT_EQUAL(50, (int)d[2]["up"]); TEST_ASSERT_EQUAL(12, (int)d[2]["boot"]);
  EventLog e; TEST_ASSERT_EQUAL_STRING("[]", e.toJson().c_str());
}
void test_blob_size_fits_nvs() { TEST_ASSERT_TRUE(EventLog::BLOB_BYTES < 1000); TEST_ASSERT_EQUAL(16, (int)sizeof(EvEntry)); }

void setUp() {}
void tearDown() {}
int main() {
  UNITY_BEGIN();
  RUN_TEST(test_ring_keeps_latest_32); RUN_TEST(test_same_event_is_merged_into_count); RUN_TEST(test_flush_rate_limits);
  RUN_TEST(test_serialize_roundtrip_and_corruption); RUN_TEST(test_json); RUN_TEST(test_blob_size_fits_nvs);
  return UNITY_END();
}
