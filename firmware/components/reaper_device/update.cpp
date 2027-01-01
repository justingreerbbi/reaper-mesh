#include "reaper/update.hpp"
#include "reaper/version.hpp"
#include <algorithm>
#include <cstring>

namespace reaper::device {
namespace {
constexpr char kPrefix[] = "\x01reaper-fw:";
constexpr std::size_t kPrefixBytes = sizeof(kPrefix) - 1;
constexpr std::size_t kMarkerBytes =
    kPrefixBytes + sizeof(kBoardId) - 1 + 1 + sizeof(kFirmwareVersion) - 1 + 1;
constexpr std::array<char, kMarkerBytes + 1> marker() {
  std::array<char, kMarkerBytes + 1> out{};
  std::size_t at = 0;
  for (std::size_t i = 0; i < kPrefixBytes; ++i)
    out[at++] = kPrefix[i];
  for (std::size_t i = 0; i + 1 < sizeof(kBoardId); ++i)
    out[at++] = kBoardId[i];
  out[at++] = ':';
  for (std::size_t i = 0; i + 1 < sizeof(kFirmwareVersion); ++i)
    out[at++] = kFirmwareVersion[i];
  out[at++] = '\x02';
  return out;
}
// The search below takes the prefix from here, so an image holds it only once.
constexpr std::array<char, kMarkerBytes + 1> kMarker = marker();

// Finds the marker in an image read piece by piece.
class MarkerSearch {
 public:
  void feed(const std::uint8_t* data, std::size_t size, const char* own) {
    for (std::size_t i = 0; i < size && !found_; ++i) {
      const auto byte = data[i];
      if (used_ < kPrefixBytes) {
        // 0x01 appears only at the start of the prefix, so nothing can overlap.
        used_ = byte == static_cast<std::uint8_t>(own[used_])
                    ? used_ + 1
                    : (byte == static_cast<std::uint8_t>(own[0]) ? 1 : 0);
        length_ = 0;
      } else if (byte == 2) {
        text_[length_] = 0;
        found_ = true;
      } else if (byte < 0x21 || byte > 0x7e || length_ + 1 == text_.size()) {
        used_ = byte == 1 ? 1 : 0;
      } else {
        text_[length_++] = static_cast<char>(byte);
      }
    }
  }
  // "board:firmware", or nullptr.
  const char* text() const { return found_ ? text_.data() : nullptr; }

 private:
  std::array<char, 100> text_{};
  std::size_t used_ = 0, length_ = 0;
  bool found_ = false;
};

// The three numbers of "...-vA.B.C...", as one that compares. False if there are none.
bool version_number(const char* firmware, std::uint64_t& out) {
  const char* at = nullptr;
  for (const char* next = firmware; (next = std::strstr(next, "-v")); next += 2)
    at = next + 2;
  if (!at)
    return false;
  out = 0;
  for (unsigned part = 0; part < 3; ++part) {
    std::uint32_t value = 0;
    unsigned digits = 0;
    for (; *at >= '0' && *at <= '9' && digits < 5; ++at, ++digits)
      value = value * 10 + static_cast<unsigned>(*at - '0');
    if (!digits || (part < 2 && *at++ != '.'))
      return false;
    out = out << 20 | value;
  }
  return true;
}
struct ImageReader {
  UpdatePlatform& platform;
  MarkerSearch search{};
};
bool read_image(void* context, std::uint32_t offset, std::uint8_t* out, std::size_t size) {
  auto& image = *static_cast<ImageReader*>(context);
  if (!image.platform.read(offset, out, size))
    return false;
  image.search.feed(out, size, firmware_marker());
  return true;
}
}  // namespace

const char* firmware_marker() {
  // Through a volatile pointer, so the compiler keeps the text whole in the image.
  static const char* const volatile text = kMarker.data();
  return text;
}
std::uint32_t Updater::approved_seconds(std::uint64_t now) const {
  if (!approved_ || now - approved_at_ >= kApprovalMs)
    return 0;
  return static_cast<std::uint32_t>((kApprovalMs - (now - approved_at_) + 999) / 1000);
}
const char* Updater::begin(std::uint32_t size, const crypto::Key& sha256, bool physical,
                           std::uint64_t now) {
  if (state_ == State::Restarting)
    return "busy";
  // The same image again: its first begin was permitted, so this only carries on.
  if (state_ == State::Receiving && size == size_ && sha256 == sha256_) {
    last_ = now;
    return nullptr;
  }
  if (!permitted(physical, now))
    return "needs-button";
  if (!size || size > platform_.capacity())
    return "too-large";
  cancel();
  if (const char* reason = platform_.begin(size))
    return reason;
  state_ = State::Receiving;
  size_ = size;
  received_ = 0;
  sha256_ = sha256;
  last_ = now;
  return nullptr;
}
const char* Updater::block(const std::uint8_t* data, std::size_t size, std::uint64_t now) {
  if (state_ != State::Receiving)
    return "not-started";
  if (!data || size <= kBlockHeader || data[0] != kBulkFirmware ||
      std::memcmp(data + 5, sha256_.data(), 4))
    return "damaged";
  const auto offset = std::uint32_t(data[1]) | std::uint32_t(data[2]) << 8 |
                      std::uint32_t(data[3]) << 16 | std::uint32_t(data[4]) << 24;
  last_ = now;
  // A repeated or early block is not an error: the reply says which one is next.
  if (offset != received_)
    return nullptr;
  const auto count = std::min(kBlockBytes, size_ - received_);
  if (size - kBlockHeader != count)
    return "damaged";
  if (const char* reason = platform_.write(offset, data + kBlockHeader, count))
    return fail(reason);
  received_ += count;
  return nullptr;
}
const char* Updater::check() {
  ImageReader image{platform_};
  crypto::Key actual{};
  if (!crypto::sha256(read_image, &image, size_, actual))
    return "storage";
  if (actual != sha256_)
    return "damaged";
  const char* text = image.search.text();
  const char* split = text ? std::strchr(text, ':') : nullptr;
  std::uint64_t offered = 0, running = 0;
  if (!split || !version_number(split + 1, offered))
    return "not-firmware";
  if (static_cast<std::size_t>(split - text) != sizeof(kBoardId) - 1 ||
      std::memcmp(text, kBoardId, sizeof(kBoardId) - 1))
    return "wrong-board";
  // Older firmware may not read the settings a newer one saved.
  if (version_number(kFirmwareVersion, running) && offered < running)
    return "older-firmware";
  return nullptr;
}
const char* Updater::finish(std::uint64_t now) {
  if (state_ == State::Restarting)
    return nullptr;
  if (state_ != State::Receiving)
    return "not-started";
  if (received_ != size_)
    return "incomplete";
  if (const char* reason = check())
    return fail(reason);
  if (const char* reason = platform_.accept(size_))
    return fail(reason);
  state_ = State::Restarting;
  last_ = now;
  return nullptr;
}
const char* Updater::fail(const char* reason) {
  cancel();
  state_ = State::Failed;
  return reason;
}
void Updater::cancel() {
  if (state_ == State::Restarting)
    return;
  if (state_ == State::Receiving)
    platform_.cancel();
  state_ = State::Idle;
  size_ = received_ = 0;
  sha256_ = {};
}
const char* Updater::allow(bool on, bool physical, std::uint64_t now) {
  // Turning it off needs nothing; turning it on is as strong as an update.
  if (on && !permitted(physical, now))
    return "needs-button";
  return platform_.allow(on) ? nullptr : "storage";
}
void Updater::tick(std::uint64_t now) {
  if (state_ == State::Receiving && now - last_ >= kIdleMs)
    cancel();
}
}  // namespace reaper::device
