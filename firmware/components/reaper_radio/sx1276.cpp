#include "reaper/sx1276.hpp"
#include <cstring>
namespace reaper::radio {
namespace {
// As on the SX1262: with nothing heard for this long the receiver may be stuck, and a frame this
// board just sent gets time for its answer.
constexpr std::uint64_t kQuietMs = 60000, kAnswerMs = 4000;
constexpr std::uint64_t kCheckMs = 1000;
std::uint32_t frequency_steps(std::uint8_t profile) {  // 32 MHz reference.
  return static_cast<std::uint32_t>(
      (std::uint64_t(mesh::radio_profile(profile).frequency_hz) << 19) / 32000000);
}
std::uint8_t rate(std::uint8_t profile) {
  return static_cast<std::uint8_t>(mesh::radio_profile(profile).spreading_factor << 4 | 4);
}
}  // namespace
bool Sx1276::transfer(std::uint8_t reg, const std::uint8_t* input, std::uint8_t* output,
                      std::size_t size) {
  if (!size || size > mesh::kMaxPacketBytes)
    return false;
  std::array<std::uint8_t, mesh::kMaxPacketBytes + 1> tx{}, rx{};
  tx[0] = reg;
  if (input)
    std::memcpy(tx.data() + 1, input, size);
  if (!bus_.ready(20) || !bus_.transfer(tx.data(), rx.data(), size + 1) || !bus_.ready(20)) {
    stop();
    return false;
  }
  if (output)
    std::memcpy(output, rx.data() + 1, size);
  return true;
}
bool Sx1276::read(std::uint8_t reg, std::uint8_t& value) {
  return transfer(reg & 0x7f, nullptr, &value, 1);
}
bool Sx1276::write(std::uint8_t reg, std::uint8_t value) {
  return transfer(reg | 0x80, &value, nullptr, 1);
}
void Sx1276::stop() {
  bus_.off();
  healthy_ = receive_ = allow_tx_ = transmitting_ = false;
}
// Datasheet 5.5.5, on the high-frequency port. Below the noise, the SNR is what is left of the
// frame in that reading.
mesh::Signal Sx1276::signal() {
  std::uint8_t snr = 0, rssi = 0;
  if (!read(0x19, snr) || !read(0x1a, rssi))
    return {};
  const int quarters = static_cast<std::int8_t>(snr);
  return mesh::make_signal(quarters < 0 ? -157 + rssi + quarters / 4 : -157 + rssi * 16 / 15,
                           quarters);
}
bool Sx1276::listen() {
  return write(0x0d, 0) && write(0x12, 0xff) && write(0x01, 0x85);
}
bool Sx1276::configure(std::uint8_t profile, mesh::TxLevel level, bool boost, bool receive,
                       bool transmit) {
  stop();
  if (level > mesh::TxLevel::High || !mesh::valid_profile(profile))
    return false;
  profile_ = profile;
  level_ = level;
  boost_ = boost;
  channel_.configure(profile);
  budget_.boost(boost);
  receive_ = receive;
  allow_tx_ = receive && transmit;
  timed_ = false;
  return start();
}
// Resets the chip and sets it up from nothing, twice if the first try fails.
bool Sx1276::start() {
  const bool receive = receive_, transmit = allow_tx_;
  for (int attempt = 0; attempt < 2; ++attempt) {
    if (setup()) {
      healthy_ = true;
      receive_ = receive;
      allow_tx_ = transmit;
      return !receive || listen();
    }
  }
  stop();
  return false;
}
bool Sx1276::setup() {
  if (!bus_.reset() || !read(0x42, version_) || version_ != 0x12)
    return false;
  // Sleep before switching the LoRa register bank.
  const auto frequency = frequency_steps(profile_);
  // T-Beam routes PA_BOOST only. Boost keeps the same output setting and raises the PA DAC, with
  // the current limit raised from 100 mA to 140 mA to allow for it.
  const auto pa = std::uint8_t(0x80 | (dbm(level_) - 2));
  return write(0x01, 0x00) && write(0x01, 0x80) && write(0x01, 0x81) &&
         write(0x06, std::uint8_t(frequency >> 16)) && write(0x07, std::uint8_t(frequency >> 8)) &&
         write(0x08, std::uint8_t(frequency)) && write(0x09, pa) && write(0x0a, 0x09) &&
         write(0x0b, boost_ ? 0x31 : 0x2b) && write(0x4d, boost_ ? 0x87 : 0x84) &&
         write(0x0c, 0x23) && write(0x0e, 0) && write(0x0f, 0) && write(0x11, 0) &&
         write(0x1d, 0x92) && write(0x1e, rate(profile_)) && write(0x26, 0x04) && write(0x20, 0) &&
         write(0x21, mesh::radio_profile(profile_).preamble) &&
         write(0x23, mesh::kMaxPacketBytes) &&
         // Bit 7 set is the reset value, and errata 2.3 asks for it at 500 kHz. Clearing it left
         // the receiver set up for a narrower bandwidth than it uses.
         write(0x31, 0x83) && write(0x37, 0x0a) && write(0x39, 0x52) && write(0x33, 0x27) &&
         write(0x3b, 0x1d) && write(0x36, 0x02) && write(0x3a, 0x64) && write(0x40, 0) &&
         write(0x12, 0xff) && settled(0x81);
}
// Whether the chip is in this mode with the settings it needs to hear anything. A chip that
// restarted by itself answers as before, but on another frequency and with another modem.
bool Sx1276::settled(std::uint8_t mode) {
  const auto frequency = frequency_steps(profile_);
  const auto matches = [this](std::uint8_t reg, std::uint8_t value) {
    std::uint8_t actual = 0;
    return read(reg, actual) && actual == value;
  };
  return matches(0x01, mode) && matches(0x06, std::uint8_t(frequency >> 16)) &&
         matches(0x07, std::uint8_t(frequency >> 8)) && matches(0x08, std::uint8_t(frequency)) &&
         matches(0x1d, 0x92) && matches(0x1e, rate(profile_)) && matches(0x39, 0x52);
}
// Sets the chip up again when it has lost its settings, and after each quiet minute, when it may
// have gone deaf in a way that its settings do not show.
void Sx1276::refresh(std::uint64_t now) {
  if (!timed_) {
    timed_ = true;
    heard_ = now;
    sent_ = 0;
    check_at_ = now + kCheckMs;
  }
  if (!receive_ || transmitting_)
    return;
  if (now >= check_at_) {
    check_at_ = now + kCheckMs;
    if (!settled(0x85)) {
      // Looks twice, because the mode takes a moment to change.
      bus_.pause(2);
      if (healthy_ && !settled(0x85) && healthy_) {
        ++lost_;
        heard_ = now;
        channel_.received();
        start();
      }
      return;
    }
  }
  if (now < heard_ + kQuietMs || channel_.waiting(now) || (sent_ && now < sent_ + kAnswerMs))
    return;
  // A preamble it has locked onto may become a frame, but one that never does can't hold this up.
  std::uint8_t status = 0;
  if (now < heard_ + kQuietMs + kAnswerMs && (!read(0x18, status) || (status & 0x02)))
    return;
  heard_ = now;
  start();
}
bool Sx1276::channel_busy(std::uint64_t now) {
  std::uint8_t status = 0;
  // A preamble this chip has locked onto, which it reports only here.
  if (!read(0x18, status))
    return true;
  if ((status & 0x02) && channel_.found(now))
    return true;
  if (!write(0x01, 0x81) || !write(0x12, 0xff) || !write(0x01, 0x87))
    return true;
  for (std::uint32_t waited = 0; waited < channel_.limit_ms(); waited += 2) {
    bus_.pause(2);
    std::uint8_t irq = 0;
    if (!read(0x12, irq))
      return true;
    if (!(irq & 0x04))
      continue;
    if (!(irq & 0x01))
      break;
    if (!channel_.found(now))
      return false;
    listen();
    return true;
  }
  channel_.quiet();
  return false;
}
Start Sx1276::transmit(const std::uint8_t* bytes, std::size_t size, std::uint64_t now) {
  if (!healthy_)
    return Start::Fault;
  if (!allow_tx_ || !mesh::valid_frame_layout(bytes, size))
    return Start::Rejected;
  if (transmitting_)
    return Start::Wait;
  if (channel_.waiting(now) || wait_ms(now, size))
    return Start::Wait;
  if (channel_busy(now))
    return healthy_ ? Start::Wait : Start::Fault;
  // Past the check, so nothing below waits.
  if (!budget_.reserve(now, cost(size))) {
    listen();
    return Start::Wait;
  }
  const auto timeout = mesh::airtime_ms(size, mesh::radio_profile(profile_)) + 900;
  if (!write(0x01, 0x81) || !write(0x0d, 0) || !write(0x22, size) ||
      !transfer(0x80, bytes, nullptr, size) || !write(0x12, 0xff) || !write(0x01, 0x83))
    return Start::Fault;
  transmitting_ = true;
  deadline_ = now + timeout + 100;
  return Start::Started;
}
Event Sx1276::poll(std::uint64_t now) {
  Event event{};
  if (!healthy_)
    return event;
  std::uint8_t irq = 0;
  const bool active = transmitting_;
  if (!read(0x12, irq) || (irq && !write(0x12, irq))) {
    event.tx_done = active;
    return event;
  }
  if (transmitting_ && ((irq & 0x08) || now >= deadline_)) {
    event.tx_done = true;
    event.tx_success = (irq & 0x08) && now < deadline_;
    transmitting_ = false;
    sent_ = now;
    if (receive_)
      listen();
  } else if (!transmitting_) {
    if (irq & 0x10)
      channel_.header(now);
    if (irq & 0x60)
      channel_.received();
  }
  if (!active && (irq & 0x40) && !(irq & 0x20)) {
    std::uint8_t size = 0, start = 0;
    if (read(0x13, size) && size >= mesh::kMinFrameBytes && size <= mesh::kMaxPacketBytes &&
        read(0x10, start) && write(0x0d, start) && transfer(0, nullptr, event.bytes.data(), size)) {
      if (mesh::valid_frame_layout(event.bytes.data(), size)) {
        event.received = true;
        event.size = size;
        event.signal = signal();
        heard_ = now;
      }
    }
  }
  if (healthy_ && !active)
    refresh(now);
  return event;
}
}  // namespace reaper::radio
