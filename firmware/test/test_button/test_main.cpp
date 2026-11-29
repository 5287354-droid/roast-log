// ボタンの状態機械（SOFT_V3 7.4 / K5）の試験
//  起動時から押されたまま / 10 秒 → 離す（3 秒以内なら実行）/ 13 秒を過ぎて離す / 16 秒押されっぱなし / チャタリング / 短押し
#include <unity.h>
#include <vector>
#include "ButtonFsm.h"

// 20ms ごとに読む模擬。press(ms) で押したまま ms 進め、release(ms) で離したまま進める
struct Rig {
  ButtonFsm b; uint32_t now = 1000; bool down = false;
  std::vector<int> ev;
  void step(bool d) { ButtonFsm::Event e = b.update(now, d); if (e != ButtonFsm::NONE) ev.push_back((int)e); now += 20; }
  void hold(uint32_t ms, bool d) { down = d; for (uint32_t t = 0; t < ms; t += 20) step(d); }
  int count(ButtonFsm::Event e) const { int n = 0; for (int x : ev) if (x == (int)e) n++; return n; }
  bool any() const { return !ev.empty(); }
};

void test_idle_after_boot_release_1s() {
  Rig r; r.hold(500, false);
  r.hold(100, true); r.hold(200, false);                  // 起動後 500ms ではまだ無視される（短押しにならない）
  TEST_ASSERT_FALSE(r.any());
  Rig q; q.hold(1200, false); q.hold(200, true); q.hold(200, false);
  TEST_ASSERT_EQUAL(1, q.count(ButtonFsm::SHORT));        // 1 秒離されたあとなら受け付ける
}

void test_held_since_boot_is_ignored_until_released_1s() {
  Rig r; r.hold(20000, true);                              // 起動時から 20 秒押されたまま → 何も起きない
  TEST_ASSERT_FALSE(r.any());
  TEST_ASSERT_FALSE(r.b.armed());
  r.hold(500, false);                                      // 離しても、1 秒見るまでは無視
  r.hold(300, true); r.hold(100, false);
  TEST_ASSERT_FALSE(r.any());
  r.hold(1200, false);                                     // 1 秒離されたので、これ以降は受け付ける
  r.hold(11000, true); r.hold(200, false);
  TEST_ASSERT_EQUAL(1, r.count(ButtonFsm::LONG));
}

void test_short_press() {
  Rig r; r.hold(1500, false);
  r.hold(300, true); r.hold(200, false);
  TEST_ASSERT_EQUAL(1, r.count(ButtonFsm::SHORT)); TEST_ASSERT_EQUAL(1, (int)r.ev.size());
  r.hold(4000, true); r.hold(200, false);                  // 4 秒も短押し（5 秒以内）
  TEST_ASSERT_EQUAL(2, r.count(ButtonFsm::SHORT));
  r.hold(7000, true); r.hold(200, false);                  // 7 秒は何もしない（以前の 5 秒長押しは廃止）
  TEST_ASSERT_EQUAL(2, (int)r.ev.size());
}

void test_long_10s_then_release_within_3s_executes() {
  Rig r; r.hold(1500, false);
  r.hold(9000, true);
  TEST_ASSERT_FALSE(r.b.armed()); TEST_ASSERT_EQUAL(0, (int)r.ev.size());   // 9 秒ではまだ
  r.hold(1500, true);                                                       // 10.5 秒: 速い点滅
  TEST_ASSERT_TRUE(r.b.armed()); TEST_ASSERT_EQUAL(1, r.count(ButtonFsm::ARMED));
  r.hold(1000, true);                                                       // 11.5 秒
  TEST_ASSERT_TRUE(r.b.armed());
  r.hold(100, false);                                                       // 離す
  TEST_ASSERT_EQUAL(1, r.count(ButtonFsm::LONG)); TEST_ASSERT_FALSE(r.b.armed());
  TEST_ASSERT_EQUAL(0, r.count(ButtonFsm::EXPIRED)); TEST_ASSERT_EQUAL(0, r.count(ButtonFsm::STUCK));
}

void test_release_after_13s_does_nothing() {
  Rig r; r.hold(1500, false);
  r.hold(13600, true);                                                      // 点滅は 13 秒で終わっている
  TEST_ASSERT_FALSE(r.b.armed());
  r.hold(200, false);
  TEST_ASSERT_EQUAL(0, r.count(ButtonFsm::LONG)); TEST_ASSERT_EQUAL(1, r.count(ButtonFsm::EXPIRED));
}

void test_stuck_16s_is_logged_and_ignored_until_release() {
  Rig r; r.hold(1500, false);
  r.hold(16000, true);
  TEST_ASSERT_EQUAL(1, r.count(ButtonFsm::STUCK)); TEST_ASSERT_EQUAL(0, r.count(ButtonFsm::LONG));
  r.hold(30000, true);
  TEST_ASSERT_EQUAL(1, r.count(ButtonFsm::STUCK));                          // 何度も出さない
  r.hold(200, false);                                                       // 離しても実行しない
  TEST_ASSERT_EQUAL(0, r.count(ButtonFsm::LONG)); TEST_ASSERT_FALSE(r.b.armed());
  r.hold(300, true); r.hold(100, false);                                    // 離してすぐの短押しは、1 秒見るまで無視
  TEST_ASSERT_EQUAL(0, r.count(ButtonFsm::SHORT));
  r.hold(1500, false); r.hold(300, true); r.hold(200, false);
  TEST_ASSERT_EQUAL(1, r.count(ButtonFsm::SHORT));
}

void test_chattering_is_filtered() {
  Rig r; r.hold(1500, false);
  // 20ms ごとに 1 回だけ「押された」と読むノイズ（3 回続かない）
  for (int i = 0; i < 100; i++) { r.step(i % 2 == 0); }
  TEST_ASSERT_FALSE(r.any());
  // 2 回だけ続くノイズ
  for (int i = 0; i < 30; i++) { r.step(i % 4 < 2); }
  TEST_ASSERT_FALSE(r.any());
  // 押した瞬間のチャタリング（離 押 離 押 押 押 …）のあと、本当に押して離す
  bool pat[] = {true, false, true, false, true, true, true, true, true, true, true, true, true, true};
  for (bool d : pat) r.step(d);
  r.hold(400, true); r.hold(300, false);
  TEST_ASSERT_EQUAL(1, r.count(ButtonFsm::SHORT)); TEST_ASSERT_EQUAL(1, (int)r.ev.size());
}

void test_long_press_with_noise_during_hold_still_armed() {
  Rig r; r.hold(1500, false);
  for (uint32_t t = 0; t < 10500; t += 20) r.step(!(t == 5000));            // 途中 1 回だけ「離れた」と読んでも、3 回続かないので押下のまま
  TEST_ASSERT_TRUE(r.b.armed());
  r.hold(100, false);
  TEST_ASSERT_EQUAL(1, r.count(ButtonFsm::LONG));
}

void test_millis_wrap() {
  Rig r; r.now = 0xFFFFFFFFu - 5000; r.hold(1500, false);                   // 49 日で millis が回っても動く
  r.hold(300, true); r.hold(200, false);
  TEST_ASSERT_EQUAL(1, r.count(ButtonFsm::SHORT));
  r.hold(10500, true); r.hold(100, false);
  TEST_ASSERT_EQUAL(1, r.count(ButtonFsm::LONG));
}

void setUp() {}
void tearDown() {}
int main() {
  UNITY_BEGIN();
  RUN_TEST(test_idle_after_boot_release_1s); RUN_TEST(test_held_since_boot_is_ignored_until_released_1s);
  RUN_TEST(test_short_press); RUN_TEST(test_long_10s_then_release_within_3s_executes); RUN_TEST(test_release_after_13s_does_nothing);
  RUN_TEST(test_stuck_16s_is_logged_and_ignored_until_release); RUN_TEST(test_chattering_is_filtered);
  RUN_TEST(test_long_press_with_noise_during_hold_still_armed); RUN_TEST(test_millis_wrap);
  return UNITY_END();
}
