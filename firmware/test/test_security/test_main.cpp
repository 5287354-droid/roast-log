// Host / Origin の許可リスト（SOFT_V3 8.3-1・2）と、/wifi の「試しにつないでから保存」の状態（F9）、初期設定モードの 10 分（7.4）
#include <unity.h>
#include "net/HostGuard.h"
#include "net/WifiTrial.h"

using namespace hostguard;
static const char* IP = "192.168.1.42";

void test_host_allowlist() {
  TEST_ASSERT_TRUE(hostAllowed("192.168.1.42", IP, "roast"));
  TEST_ASSERT_TRUE(hostAllowed("roast.local", IP, "roast"));
  TEST_ASSERT_TRUE(hostAllowed("roast", IP, "roast"));
  TEST_ASSERT_TRUE(hostAllowed("192.168.4.1", IP, "roast"));
  TEST_ASSERT_TRUE(hostAllowed("192.168.4.1", "", "roast"));          // IP がまだ無くても AP の IP は通る
}
void test_host_case_port_dot() {
  TEST_ASSERT_TRUE(hostAllowed("ROAST.LOCAL", IP, "roast"));
  TEST_ASSERT_TRUE(hostAllowed("Roast.Local:80", IP, "roast"));
  TEST_ASSERT_TRUE(hostAllowed("192.168.1.42:8080", IP, "roast"));
  TEST_ASSERT_TRUE(hostAllowed("roast.local.", IP, "roast"));         // 末尾のドット
  TEST_ASSERT_TRUE(hostAllowed("roast.local", IP, "Roast"));          // 機器名が大文字で保存されていても
  TEST_ASSERT_TRUE(hostAllowed("my-roaster.local", IP, "my-roaster"));
}
void test_host_rejects() {
  TEST_ASSERT_FALSE(hostAllowed("", IP, "roast"));                    // 空
  TEST_ASSERT_FALSE(hostAllowed("evil.example", IP, "roast"));        // DNS リバインディング
  TEST_ASSERT_FALSE(hostAllowed("evil.example:80", IP, "roast"));
  TEST_ASSERT_FALSE(hostAllowed("roast.local.evil.example", IP, "roast"));
  TEST_ASSERT_FALSE(hostAllowed("evilroast.local", IP, "roast"));
  TEST_ASSERT_FALSE(hostAllowed("192.168.1.43", IP, "roast"));        // 別の IP
  TEST_ASSERT_FALSE(hostAllowed("192.168.1.42.evil.example", IP, "roast"));
  TEST_ASSERT_FALSE(hostAllowed("roast.local:", IP, "roast"));        // ポートが空
  TEST_ASSERT_FALSE(hostAllowed("roast.local:80x", IP, "roast"));
  TEST_ASSERT_FALSE(hostAllowed("roast.local:123456", IP, "roast"));
  TEST_ASSERT_FALSE(hostAllowed("[::1]", IP, "roast"));
  TEST_ASSERT_FALSE(hostAllowed("roast.local\r\nX: y", IP, "roast"));
  TEST_ASSERT_FALSE(hostAllowed("0.0.0.0", "0.0.0.0", "roast"));      // IP が未取得の 0.0.0.0 は許可しない
  TEST_ASSERT_FALSE(hostAllowed("roast.local", IP, ""));              // 名前が空なら名前では通さない
}
void test_origin() {
  TEST_ASSERT_TRUE(originAllowed("http://roast.local", IP, "roast"));
  TEST_ASSERT_TRUE(originAllowed("http://ROAST.local:80", IP, "roast"));
  TEST_ASSERT_TRUE(originAllowed("http://192.168.1.42", IP, "roast"));
  TEST_ASSERT_TRUE(originAllowed("http://192.168.4.1", IP, "roast"));
  TEST_ASSERT_FALSE(originAllowed("", IP, "roast"));
  TEST_ASSERT_FALSE(originAllowed("null", IP, "roast"));              // sandbox iframe や file:// からのもの
  TEST_ASSERT_FALSE(originAllowed("https://roast.local", IP, "roast"));
  TEST_ASSERT_FALSE(originAllowed("https://claude.ai", IP, "roast"));
  TEST_ASSERT_FALSE(originAllowed("http://evil.example", IP, "roast"));
  TEST_ASSERT_FALSE(originAllowed("http://roast.local@evil.example", IP, "roast"));
  TEST_ASSERT_FALSE(originAllowed("http://roast.local/evil", IP, "roast"));
  TEST_ASSERT_FALSE(originAllowed("http://roast.local.evil.example", IP, "roast"));
}

// ---- 試しにつなぐ（F9）
void test_trial_success_only_when_connected() {
  WifiTrial t; t.begin(1000);
  TEST_ASSERT_EQUAL(WifiTrial::TRYING, t.step(1100, false, 0));
  TEST_ASSERT_EQUAL(WifiTrial::TRYING, t.step(10000, false, 0));
  TEST_ASSERT_EQUAL(WifiTrial::OK, t.step(12000, true, 0));
  TEST_ASSERT_EQUAL(WifiTrial::OK, t.step(40000, false, 0));          // 終わったら動かない
  TEST_ASSERT_EQUAL_STRING("ok", t.phaseName());
}
void test_trial_bad_password_fails_fast() {
  WifiTrial t; t.begin(0);
  TEST_ASSERT_EQUAL(WifiTrial::FAIL, t.step(3000, false, 15));        // 4WAY_HANDSHAKE_TIMEOUT
  TEST_ASSERT_EQUAL(TE_BAD_PASSWORD, t.err());
  TEST_ASSERT_EQUAL_STRING("bad_password", trialErrName(t.err()));
  WifiTrial u; u.begin(0);
  TEST_ASSERT_EQUAL(WifiTrial::FAIL, u.step(3000, false, 202));       // AUTH_FAIL
  TEST_ASSERT_EQUAL(TE_BAD_PASSWORD, u.err());
}
void test_trial_not_found_and_timeout() {
  WifiTrial t; t.begin(0);
  TEST_ASSERT_EQUAL(WifiTrial::TRYING, t.step(2000, false, 201));     // NO_AP_FOUND は再試行されるので、すぐには確定しない
  TEST_ASSERT_EQUAL(WifiTrial::TRYING, t.step(19999, false, 0));
  TEST_ASSERT_EQUAL(WifiTrial::FAIL, t.step(20000, false, 0));
  TEST_ASSERT_EQUAL(TE_NOT_FOUND, t.err());
  WifiTrial u; u.begin(5000);
  TEST_ASSERT_EQUAL(WifiTrial::TRYING, u.step(24999, false, 8));      // 決め手にならない理由
  TEST_ASSERT_EQUAL(WifiTrial::FAIL, u.step(25000, false, 8));
  TEST_ASSERT_EQUAL(TE_TIMEOUT, u.err());
  TEST_ASSERT_EQUAL_STRING("timeout", trialErrName(u.err()));
}
void test_trial_connect_just_before_timeout_wins() {
  WifiTrial t; t.begin(0);
  TEST_ASSERT_EQUAL(WifiTrial::OK, t.step(19999, true, 201));
}
void test_trial_restart() {
  WifiTrial t; t.begin(0); t.step(100, false, 15);
  TEST_ASSERT_EQUAL(WifiTrial::FAIL, t.phase());
  t.begin(50000);
  TEST_ASSERT_EQUAL(WifiTrial::TRYING, t.phase()); TEST_ASSERT_EQUAL(TE_NONE, t.err());
  t.reset(); TEST_ASSERT_EQUAL(WifiTrial::IDLE, t.phase());
}

// ---- 初期設定モードの 10 分
void test_setup_timer() {
  SetupTimer s;
  TEST_ASSERT_FALSE(s.expired(10000000));                              // 入っていなければ時間切れにならない
  s.enter(1000);
  TEST_ASSERT_FALSE(s.expired(1000 + SETUP_IDLE_MS - 1));
  s.touch(300000);                                                     // 何かされた
  TEST_ASSERT_FALSE(s.expired(300000 + SETUP_IDLE_MS - 1));
  TEST_ASSERT_TRUE(s.expired(300000 + SETUP_IDLE_MS));
  s.leave(); TEST_ASSERT_FALSE(s.expired(99999999)); TEST_ASSERT_FALSE(s.active());
  s.touch(5); TEST_ASSERT_FALSE(s.active());                           // 入っていないときの touch は何もしない
}

void setUp() {}
void tearDown() {}
int main() {
  UNITY_BEGIN();
  RUN_TEST(test_host_allowlist); RUN_TEST(test_host_case_port_dot); RUN_TEST(test_host_rejects); RUN_TEST(test_origin);
  RUN_TEST(test_trial_success_only_when_connected); RUN_TEST(test_trial_bad_password_fails_fast); RUN_TEST(test_trial_not_found_and_timeout);
  RUN_TEST(test_trial_connect_just_before_timeout_wins); RUN_TEST(test_trial_restart); RUN_TEST(test_setup_timer);
  return UNITY_END();
}
