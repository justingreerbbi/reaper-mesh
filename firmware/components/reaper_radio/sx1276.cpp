#include "reaper/sx1276.hpp"
#include <cstring>
namespace reaper::radio {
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
  if (level > mesh::TxLevel::High || !mesh::valid_profile(profile) || !bus_.reset() ||
      !read(0x42, version_) || version_ != 0x12) {
    stop();
    return false;
  }
  profile_ = profile;
  channel_.configure(profile);
  budget_.boost(boost);
  // Sleep before switching the LoRa register bank; 32 MHz reference, 915 MHz.
  const std::uint32_t frequency =
      (std::uint64_t(mesh::radio_profile(profile).frequency_hz) << 19) / 32000000;
  // T-Beam routes PA_BOOST only. Boost keeps the same output setting and raises the PA DAC, with
  // the current limit raised from 100 mA to 140 mA to allow for it.
  const auto pa = std::uint8_t(0x80 | (dbm(level) - 2));
  if (!write(0x01, 0x00) || !write(0x01, 0x80) || !write(0x01, 0x81) ||
      !write(0x06, std::uint8_t(frequency >> 16)) || !write(0x07, std::uint8_t(frequency >> 8)) ||
      !write(0x08, std::uint8_t(frequency)) || !write(0x09, pa) || !write(0x0a, 0x09) ||
      !write(0x0b, boost ? 0x31 : 0x2b) || !write(0x4d, boost ? 0x87 : 0x84) ||
      !write(0x0c, 0x23) || !write(0x0e, 0) || !write(0x0f, 0) || !write(0x11, 0) ||
      !write(0x1d, 0x92) ||
      !write(0x1e, std::uint8_t(mesh::radio_profile(profile).spreading_factor << 4 | 4)) ||
      !write(0x26, 0x04) || !write(0x20, 0) || !write(0x21, mesh::radio_profile(profile).preamble) ||
      !write(0x23, mesh::kMaxPacketBytes) ||
      // Bit 7 set is the reset value, and errata 2.3 asks for it at 500 kHz. Clearing it left the
      // receiver set up for a narrower bandwidth than it uses.
      !write(0x31, 0x83) || !write(0x37, 0x0a) || !write(0x39, 0x52) || !write(0x33, 0x27) ||
      !write(0x3b, 0x1d) || !write(0x36, 0x02) || !write(0x3a, 0x64) || !write(0x40, 0) ||
      !write(0x12, 0xff))
    return false;
  std::uint8_t mode = 0, modem = 0, sync = 0;
  if (!read(0x01, mode) || mode != 0x81 || !read(0x1d, modem) || modem != 0x92 ||
      !read(0x39, sync) || sync != 0x52) {
    stop();
    return false;
  }
  healthy_ = true;
  receive_ = receive;
  allow_tx_ = receive && transmit;
  return !receive || listen();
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
  if (!budget_.reserve(now, cost(size)))
    return Start::Wait;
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
      }
    }
  }
  return event;
}
}  // namespace reaper::radio
