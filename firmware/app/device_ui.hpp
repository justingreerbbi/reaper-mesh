#pragma once
#include <array>
#include <cstddef>
#include <cstdint>
// Board-independent device screen: button gestures, screen state and page drawing.
// No hardware access: boards supply the raw button level and send the finished frame.
namespace reaper::ui {
inline constexpr unsigned kWidth = 128, kHeight = 64;
// SSD1306 page order: byte (y / 8) * 128 + x holds 8 vertical pixels, least significant on top.
using Frame = std::array<std::uint8_t, kWidth * kHeight / 8>;

enum class Press { None, Single, Double, Long, PairHold, ForgetHold };
// Debounces a raw button level and reports single, double and long presses, then the two longer
// Bluetooth holds as the same press continues (D47).
// A single press is reported once the double-press window has passed.
class ButtonGestures {
 public:
  static constexpr std::uint64_t kDebounceMs = 30, kDoubleMs = 300, kLongMs = 1000,
                                 kPairHoldMs = 5000, kForgetHoldMs = 15000;
  Press sample(bool pressed, std::uint64_t now);

 private:
  bool raw_ = false, stable_ = false, long_sent_ = false, pair_sent_ = false, forget_sent_ = false;
  std::uint64_t raw_since_ = 0, down_at_ = 0, released_at_ = 0;
  unsigned clicks_ = 0;
};

enum class Page : std::uint8_t { Main, Nodes, Debug };
inline constexpr unsigned kPages = 3;
enum class Stage : std::uint8_t { Icon, Title, Running };
enum class Input { Toggle, NextPage, Home };

// Screen power, current page and the startup sequence. Times are milliseconds since boot.
class Screen {
 public:
  static constexpr std::uint64_t kIconMs = 1500, kTitleMs = 1000, kDefaultTimeoutMs = 30000;
  // A timeout of 0 keeps the screen on.
  explicit Screen(std::uint64_t timeout_ms = kDefaultTimeoutMs) : timeout_(timeout_ms) {}
  void start(std::uint64_t now);
  // Any input during startup skips to the main page. With the screen off, any input wakes it
  // on the main page. With it on: Toggle turns it off, NextPage cycles, Home returns to Main.
  void input(Input, std::uint64_t now);
  // Something the user must see now: skips startup and keeps the screen on, leaving the page.
  void attention(std::uint64_t now);
  void tick(std::uint64_t now);
  // Device screen settings. With `wake`, a new message turns the screen on at the main page,
  // or restarts the timeout when it is already on.
  void settings(std::uint64_t timeout_ms, bool wake) {
    timeout_ = timeout_ms;
    wake_ = wake;
  }
  // Latest inbox sequence; messages that arrive after the screen last turned off count as new.
  void inbox(std::uint32_t latest, std::uint64_t now);
  bool on() const { return on_; }
  Stage stage() const { return stage_; }
  Page page() const { return page_; }
  std::uint32_t unread() const { return latest_ - seen_; }

 private:
  void wake(std::uint64_t now);
  void sleep();
  std::uint64_t timeout_, started_ = 0, active_ = 0;
  Stage stage_ = Stage::Icon;
  Page page_ = Page::Main;
  bool on_ = true, wake_ = false;
  std::uint32_t latest_ = 0, seen_ = 0;
};

// Status LED policy (D53): lit for a second at startup so the LED can be identified, then a short
// pulse on radio activity and a slow blink while messages are waiting. No hardware access: the
// board drives its pin with the result of update().
class Indicator {
 public:
  static constexpr std::uint64_t kStartupMs = 1000, kPulseMs = 60, kGapMs = 60, kSlowOnMs = 200,
                                 kSlowPeriodMs = 2000;
  struct Input {
    bool enabled = true;
    std::uint32_t activity = 0;  // Radio frames sent and received; any change pulses the LED.
    std::uint32_t latest = 0;    // Latest inbox sequence.
    bool seen = false;           // A button was pressed or an agent is attached.
  };
  bool update(const Input& input, std::uint64_t now);

 private:
  bool started_ = false, pending_ = false;
  std::uint32_t activity_ = 0, acknowledged_ = 0;
  std::uint64_t pulse_end_ = 0, startup_end_ = 0;
};

struct NodeRow {
  const char* name = "";
  std::uint32_t age_s = 0;
  bool position = false;
};
// Bluetooth pairing state, drawn over every page while it is not None.
enum class BleNotice { None, Open, Passkey, Full, Paired, Failed, Forgotten, Unavailable };
struct BleStatus {
  int disconnect = 0, reset = 0, notify = 0;
  BleNotice notice = BleNotice::None;
  const char* name = "";      // advertised name while pairing is open
  std::uint32_t passkey = 0;  // shown only on this screen, never sent over any link
  std::uint32_t seconds = 0;  // left in the pairing window
};
// Values shown on the pages. Strings must stay valid while render() runs.
struct Status {
  BleStatus ble{};
  const char* name = "";     // configured device label; the node ID is shown when empty
  const char* node = "";     // node ID
  const char* version = "";  // short firmware version, for example "v0.1.0"
  int battery_mv = 0;        // Voltage-only board: -1 unavailable, positive measured mV.
  unsigned reset_reason = 0;
  const char* radio = "OFF";  // RX, TX, OFF or FAULT
  bool repeater = false;      // The main page says so, and counts what it passed on.
  std::uint32_t forwarded = 0;
  std::uint32_t rx = 0, tx = 0, nodes = 0;
  std::uint32_t unread = 0;  // filled in by render() from the Screen
  int battery = -1;          // percent from a hardware measurement; negative when unknown
  bool external = false;     // plugged in (USB power present), shown with or without a battery
  std::array<NodeRow, 5> rows{};
  std::size_t row_count = 0;
  const char* usb = "";
  bool storage_ok = true;
  std::uint32_t revision = 0;
  const char* mode = "";
  int power_dbm = 0;
  std::uint32_t heap = 0, stack = 0;
  // Radio chip failures since the board started (MeshService::RadioFaults).
  std::uint32_t radio_stopped = 0, radio_lost = 0;
  std::uint8_t radio_command = 0;
  std::uint64_t uptime_s = 0;
};
void render(const Screen&, const Status&, Frame&);
// The same pages for a 64 x 32 panel (Heltec Wireless Stick V3), drawn in the frame's top-left
// corner: four rows of up to ten characters.
inline constexpr unsigned kCompactWidth = 64, kCompactHeight = 32;
void render_compact(const Screen&, const Status&, Frame&);
}  // namespace reaper::ui
