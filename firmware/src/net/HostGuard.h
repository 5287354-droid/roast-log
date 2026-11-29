#pragma once
// Host / Origin の許可リスト（SOFT_V3 8.3 の 1・2。DNS リバインディング対策）。Arduino に依存しない（native テスト対象）。
// 許可する Host: 機器の今の IP、<host>.local、<host>、192.168.4.1（ポート付き・大文字・末尾のドットも許す）。
// Origin は "http://" + 許可する Host のときだけ通す。Origin が無いのは「読み取り専用」として扱う（呼び出し側）。
#include <string>

namespace hostguard {

inline std::string lower(const std::string& s) { std::string o = s; for (auto& c : o) if (c >= 'A' && c <= 'Z') c = (char)(c + 32); return o; }

// "Roast.local:80" -> "roast.local"。形がおかしければ ""（ポートは数字 1〜5 桁のみ。[::1] のような形は許さない）
inline std::string hostOnly(const std::string& h) {
  std::string s = lower(h);
  size_t c = s.rfind(':');
  if (c != std::string::npos) {
    std::string port = s.substr(c + 1);
    if (port.empty() || port.size() > 5) return "";
    for (char ch : port) if (ch < '0' || ch > '9') return "";
    s = s.substr(0, c);
  }
  if (!s.empty() && s.back() == '.') s.pop_back();
  if (s.empty() || s.size() > 253) return "";
  for (char ch : s) if (!((ch >= 'a' && ch <= 'z') || (ch >= '0' && ch <= '9') || ch == '-' || ch == '.')) return "";
  return s;
}

inline bool hostAllowed(const std::string& hostHeader, const std::string& curIp, const std::string& hostName) {
  std::string h = hostOnly(hostHeader);
  if (h.empty()) return false;
  std::string n = lower(hostName);
  if (h == "192.168.4.1") return true;
  if (!curIp.empty() && curIp != "0.0.0.0" && h == curIp) return true;
  if (!n.empty() && (h == n || h == n + ".local")) return true;
  return false;
}

// Origin が許可リストの機器自身のページのものか。"null"・https・他のホストは false
inline bool originAllowed(const std::string& origin, const std::string& curIp, const std::string& hostName) {
  std::string o = lower(origin);
  static const std::string pre = "http://";
  if (o.compare(0, pre.size(), pre) != 0) return false;
  std::string rest = o.substr(pre.size());
  if (rest.empty() || rest.find('/') != std::string::npos || rest.find('@') != std::string::npos) return false;
  return hostAllowed(rest, curIp, hostName);
}

}  // namespace hostguard
