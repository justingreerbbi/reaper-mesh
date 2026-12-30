#include "reaper/radio.hpp"
#include "sx126x.h"
#include <array>
#include <iostream>
#include <map>
#include <vector>
#include <string>
#include <cstring>
#include <cstdlib>
namespace r = reaper::radio;
namespace m = reaper::mesh;
#define CHECK(v)                                              \
  do {                                                        \
    if (!(v)) {                                               \
      std::cerr << "line " << __LINE__ << ": " << #v << '\n'; \
      return 1;                                               \
    }                                                         \
  } while (false)
struct Bus : r::Bus {
  bool fail = false, off_called = false, channel_active = false, cad_stuck = false;
  bool amplifier = false, amplifier_in_tx = false, amplifier_in_rx = false;
  unsigned pauses = 0;
  std::array<std::uint8_t, 3> packet_status{};
  unsigned resets = 0;
  std::uint16_t irq = 0, errors = 0;
  // Register writes this soon after the image calibration are lost, as on the chip.
  bool calibrating = false;
  std::uint16_t stuck_register = 0;
  std::map<std::uint16_t, std::uint8_t> registers;
  std::vector<std::uint8_t> incoming;
  std::vector<std::vector<std::uint8_t>> commands;
  bool ready(std::uint32_t timeout) override {
    if (timeout != 20)
      std::abort();
    return !fail;
  }
  bool reset() override {
    ++resets;
    registers.clear();
    registers[0x0889] = 0x04;
    calibrating = false;
    return !fail;
  }
  void off() override {
    off_called = true;
    amplifier = false;
  }
  void transmitting(bool on) override { amplifier = on; }
  void pause(std::uint32_t ms) override {
    ++pauses;
    if (ms >= 20)
      calibrating = false;
  }
  bool transfer(const std::uint8_t* tx, std::uint8_t* rx, std::size_t size) override {
    if (size > 260 || !size)
      std::abort();
    if (fail)
      return false;
    commands.emplace_back(tx, tx + size);
    std::memset(rx, 0, size);
    if (tx[0] == 0x98)
      calibrating = true;
    const auto address = std::uint16_t(tx[1] << 8 | tx[2]);
    if (tx[0] == 0x0d && !calibrating)
      for (std::size_t i = 3; i < size; ++i)
        if (address + i - 3 != stuck_register)
          registers[address + i - 3] = tx[i];
    if (tx[0] == 0x1d)
      for (std::size_t i = 4; i < size; ++i)
        rx[i] = registers[address + i - 4];
    if (tx[0] == 0xc0)
      rx[1] = 0x24;
    if (tx[0] == 0x12) {
      rx[2] = irq >> 8;
      rx[3] = irq;
    }
    if (tx[0] == 0x02)
      irq = 0;
    if (tx[0] == 0xc5 && !cad_stuck)
      irq |= SX126X_IRQ_CAD_DONE | (channel_active ? SX126X_IRQ_CAD_DETECTED : 0);
    if (tx[0] == 0x83)
      amplifier_in_tx = amplifier;
    if (tx[0] == 0x82 || tx[0] == 0xc5)
      amplifier_in_rx = amplifier_in_rx || amplifier;
    if (tx[0] == 0x14)
      std::memcpy(rx + 2, packet_status.data(), 3);
    if (tx[0] == 0x17) {
      rx[2] = errors >> 8;
      rx[3] = errors;
    }
    if (tx[0] == 0x13) {
      rx[2] = incoming.size();
      rx[3] = 0;
    }
    if (tx[0] == 0x1e && size >= 3 + incoming.size())
      std::memcpy(rx + 3, incoming.data(), incoming.size());
    return true;
  }
  std::vector<std::uint8_t> last(std::uint8_t opcode) const {
    for (auto c = commands.rbegin(); c != commands.rend(); ++c)
      if ((*c)[0] == opcode)
        return *c;
    return {};
  }
  bool wrote(std::uint16_t reg, std::uint8_t value) const {
    for (const auto& c : commands)
      if (c[0] == 0x0d && c.size() == 4 && c[1] == reg >> 8 && c[2] == (reg & 0xff) &&
          c[3] == value)
        return true;
    return false;
  }
  bool has(std::uint8_t opcode) const {
    for (const auto& c : commands)
      if (c[0] == opcode)
        return true;
    return false;
  }
};
std::vector<std::uint8_t> packet() {
  m::Packet p{};
  p.key.origin = 1;
  p.destination = 2;
  p.key.boot = 42;
  p.key.sequence = 1;
  p.count = 1;
  p.size = p.total = 160;
  p.bytes.fill('x');
  // The driver carries bytes without reading them, so this only needs a frame's size.
  std::vector<std::uint8_t> bytes(m::kFragmentBytes + m::kMinPacketBytes);
  std::memcpy(bytes.data(), p.bytes.data(), p.size);
  bytes[0] = m::kFrameByte;
  bytes[m::kFrameHopsAt] = 0x33;
  return bytes;
}
int main(int argc, char** argv) {
  if (argc != 2)
    return 2;
  const std::string scenario = argv[1];
  Bus bus;
  r::Radio radio(bus);
  auto bytes = packet();
  if (scenario == "receive") {
    CHECK(radio.configure(m::kFastProfile, m::TxLevel::Low, false, true, false));
    CHECK(bus.resets == 1 && radio.healthy() && bus.has(0x82));
    CHECK(radio.transmit(bytes.data(), bytes.size(), 0) == r::Start::Rejected && !bus.has(0x83));
    bus.incoming = bytes;
    bus.irq = SX126X_IRQ_RX_DONE | SX126X_IRQ_CRC_ERROR;
    CHECK(!radio.poll(1).received && radio.healthy());
    CHECK(bus.wrote(0x08ac, 0x96));  // Receives at the chip's best sensitivity.
    bus.irq = SX126X_IRQ_RX_DONE;
    bus.packet_status = {180, 20, 184};  // -90 dBm, 5 dB
    auto event = radio.poll(2);
    CHECK(event.signal.rssi == 110 && event.signal.snr == 148);
    CHECK(event.received && event.size == bytes.size());
    CHECK(std::memcmp(event.bytes.data(), bytes.data(), bytes.size()) == 0);
    // Below the noise, the reading after despreading is the frame's own strength.
    bus.irq = SX126X_IRQ_RX_DONE;
    bus.packet_status = {200, std::uint8_t(-40), 236};  // -10 dB, -118 dBm
    event = radio.poll(2);
    CHECK(event.received && event.signal.rssi == 82 && event.signal.snr == 88);
    bus.incoming[0] ^= 1;  // Not a version 3 frame. Authentication happens above the driver.
    bus.irq = SX126X_IRQ_RX_DONE;
    CHECK(!radio.poll(3).received);
  } else if (scenario == "tx") {
    CHECK(radio.configure(m::kFastProfile, m::TxLevel::Medium, false, true, true));
    CHECK(r::Radio::dbm(m::TxLevel::Low) == -9 && r::Radio::dbm(m::TxLevel::Medium) == 7 &&
          r::Radio::dbm(m::TxLevel::High) == 22);
    CHECK(!bus.has(0x83));
    CHECK(radio.transmit(bytes.data(), bytes.size(), 0) == r::Start::Started &&
          radio.transmitting());
    CHECK(radio.transmit(bytes.data(), bytes.size(), 1) == r::Start::Wait);
    bus.irq = SX126X_IRQ_TX_DONE;
    auto event = radio.poll(2);
    CHECK(event.tx_done && event.tx_success && !radio.transmitting());
    CHECK(bus.amplifier_in_tx && !bus.amplifier && !bus.amplifier_in_rx);
    unsigned count = 1;
    for (; count < 300; ++count) {
      auto start = radio.transmit(bytes.data(), bytes.size(), count * 3);
      if (start == r::Start::Wait)
        break;
      CHECK(start == r::Start::Started);
      bus.irq = SX126X_IRQ_TX_DONE;
      CHECK(radio.poll(count * 3 + 1).tx_success);
    }
    CHECK(count > 225 && count < 240 && radio.wait_ms(count * 3, bytes.size()) > 0);
    CHECK(radio.transmit(bytes.data(), bytes.size(), 300000) == r::Start::Started);
    event = radio.poll(301100);
    CHECK(event.tx_done && !event.tx_success && !radio.transmitting());
    const sx126x_pkt_params_lora_t params{8, SX126X_LORA_PKT_EXPLICIT, 214, true, false};
    const sx126x_mod_params_lora_t mod{SX126X_LORA_SF7, SX126X_LORA_BW_500, SX126X_LORA_CR_4_5, 0};
    CHECK(sx126x_get_lora_time_on_air_in_ms(&params, &mod) == (m::airtime_us(214) + 999) / 1000);
  } else if (scenario == "range") {
    CHECK(radio.configure(m::kLongProfile, m::TxLevel::High, false, true, true));
    CHECK(bus.last(0x8b)[1] == 11 && bus.last(0x8b)[4] == 0);  // SF11, no low-rate optimization.
    CHECK(bus.last(0x88)[1] == 1 && bus.last(0x88)[2] == 33 && bus.last(0x88)[3] == 10);
    // The transmit limit follows the frame's 968 ms, which the old fixed second nearly met.
    CHECK(radio.transmit(bytes.data(), bytes.size(), 0) == r::Start::Started);
    const auto tx = bus.last(0x83);
    CHECK((tx[1] << 16 | tx[2] << 8 | tx[3]) == 1868 * 64);
    CHECK(!radio.poll(1800).tx_done);
    bus.irq = SX126X_IRQ_TX_DONE;
    CHECK(radio.poll(1801).tx_success);
    CHECK(!radio.configure(3, m::TxLevel::High, false, true, true));
  } else if (scenario == "channel") {
    CHECK(radio.configure(m::kLongProfile, m::TxLevel::High, false, true, true));
    // Another board is on air: go back to listening and wait.
    bus.channel_active = true;
    CHECK(radio.transmit(bytes.data(), bytes.size(), 1000) == r::Start::Wait && !bus.has(0x83));
    CHECK(bus.commands.back()[0] == 0x82 && radio.healthy());
    bus.channel_active = false;
    CHECK(radio.transmit(bytes.data(), bytes.size(), 1001) == r::Start::Wait);
    CHECK(radio.transmit(bytes.data(), bytes.size(), 1600) == r::Start::Started);
    bus.irq = SX126X_IRQ_TX_DONE;
    CHECK(radio.poll(2600).tx_success);
    // A frame still arriving is never cut off, and the end of it frees the channel at once.
    bus.irq = SX126X_IRQ_PREAMBLE_DETECTED | SX126X_IRQ_HEADER_VALID;
    radio.poll(3000);
    CHECK(radio.transmit(bytes.data(), bytes.size(), 3500) == r::Start::Wait);
    bus.incoming = bytes;
    bus.irq = SX126X_IRQ_RX_DONE;
    CHECK(radio.poll(3600).received);
    CHECK(radio.transmit(bytes.data(), bytes.size(), 3600) == r::Start::Started);
    bus.irq = SX126X_IRQ_TX_DONE;
    CHECK(radio.poll(4600).tx_success);
    // A preamble with no header after it was noise, and holds sending only briefly.
    bus.irq = SX126X_IRQ_PREAMBLE_DETECTED;
    radio.poll(5000);
    CHECK(radio.transmit(bytes.data(), bytes.size(), 5100) == r::Start::Wait);
    CHECK(radio.transmit(bytes.data(), bytes.size(), 5200) == r::Start::Started);
    bus.irq = SX126X_IRQ_TX_DONE;
    CHECK(radio.poll(6200).tx_success);
    // Interference that never stops, or a check that never ends, does not silence the radio.
    bus.channel_active = true;
    std::uint64_t now = 10000;
    while (now < 30000 && radio.transmit(bytes.data(), bytes.size(), now) == r::Start::Wait)
      now += 100;
    CHECK(now > 11000 && now < 20000);
    bus.irq = SX126X_IRQ_TX_DONE;
    CHECK(radio.poll(now + 1).tx_success);
    bus.cad_stuck = true;
    bus.pauses = 0;
    CHECK(radio.transmit(bytes.data(), bytes.size(), 40000) == r::Start::Started);
    CHECK(bus.pauses > 5 && bus.pauses < 40);
  } else if (scenario == "sharing") {
    const auto frequency = [&] {
      const auto c = bus.last(0x86);
      return std::uint32_t(c[1]) << 24 | c[2] << 16 | c[3] << 8 | c[4];
    };
    const auto steps = [](std::uint32_t hz) {
      return static_cast<std::uint32_t>((std::uint64_t(hz) << 25) / 32000000);
    };
    const auto near = [](std::uint32_t a, std::uint32_t b) { return a - b + 1 <= 2; };
    // Off, it never looks anywhere else, and Fast cannot take part.
    CHECK(radio.configure(m::kLongProfile, m::TxLevel::High, false, true, true));
    bus.commands.clear();
    CHECK(!radio.sharing() && radio.step(1) == 100 && bus.commands.empty());
    m::OtherFrame other{};
    other.net = m::Net::Meshtastic;
    other.size = 60;
    CHECK(radio.transmit_other(other, 1) == r::Start::Rejected);
    radio.share(true);
    CHECK(radio.configure(m::kFastProfile, m::TxLevel::High, false, true, true));
    CHECK(!radio.sharing() && bus.last(0x82).size());
    bus.commands.clear();
    CHECK(radio.configure(m::kLongProfile, m::TxLevel::High, false, true, true));
    CHECK(radio.sharing() && !bus.has(0x82) && bus.last(0x97)[4] == 64);
    // It looks at each network in turn, with that network's rate and sync word.
    CHECK(radio.step(10) > 0 && near(frequency(), steps(906875000)));
    CHECK(bus.last(0x8b)[1] == 11 && bus.last(0x8b)[2] == SX126X_LORA_BW_250);
    CHECK(bus.last(0x8c)[2] == 16 && bus.registers[0x0740] >> 4 == 2 &&
          bus.registers[0x0741] >> 4 == 11 && (bus.registers[0x0889] & 4));
    CHECK(bus.last(0x88)[1] == 1 && bus.last(0x88)[4] == 1);  // Two symbols, then receive.
    CHECK(radio.step(30) > 0 && near(frequency(), steps(910525000)));
    CHECK(bus.last(0x8b)[1] == 7 && bus.last(0x8b)[2] == SX126X_LORA_BW_062);
    CHECK(bus.last(0x8c)[2] == 32 && bus.registers[0x0740] >> 4 == 1 &&
          bus.registers[0x0741] >> 4 == 2 && bus.last(0x88)[1] == 2);
    CHECK(radio.step(40) > 0 && near(frequency(), steps(915000000)));
    CHECK(bus.last(0x8b)[2] == SX126X_LORA_BW_500 && bus.last(0x8c)[2] == 24 &&
          bus.registers[0x0740] >> 4 == 5 && !(bus.registers[0x0889] & 4));
    // A signal keeps it there, and nothing is sent over a frame that is arriving.
    bus.channel_active = true;
    radio.step(50);
    bus.channel_active = false;
    auto sent = bus.commands.size();
    CHECK(radio.step(75) > 100 && radio.counts(m::Net::Meshtastic).hits == 1);
    CHECK(bus.commands.size() <= sent + 2);
    CHECK(radio.transmit(bytes.data(), bytes.size(), 80) == r::Start::Wait);
    bus.irq = SX126X_IRQ_PREAMBLE_DETECTED | SX126X_IRQ_HEADER_VALID;
    CHECK(radio.step(200) > 1000);
    bus.incoming.assign(60, 0x5a);
    bus.irq = SX126X_IRQ_RX_DONE;
    radio.step(900);
    m::OtherFrame heard{};
    CHECK(radio.take_other(heard) && heard.net == m::Net::Meshtastic && heard.size == 60 &&
          heard.bytes[59] == 0x5a && !radio.take_other(heard) && !radio.poll(900).received);
    CHECK(near(frequency(), steps(910525000)));  // And on to the next.
    // A signal that comes to nothing is left when the chip gives up, or when it should have.
    bus.channel_active = true;
    radio.step(910);
    bus.channel_active = false;
    radio.step(920);
    CHECK(radio.counts(m::Net::Reaper).hits == 1);
    bus.irq = SX126X_IRQ_TIMEOUT;
    radio.step(1000);
    CHECK(radio.counts(m::Net::Reaper).empty == 1 && near(frequency(), steps(906875000)));
    // Its own network still works as before.
    radio.step(1020);
    bus.channel_active = true;
    radio.step(1030);
    bus.channel_active = false;
    radio.step(1040);
    bus.incoming = bytes;
    bus.irq = SX126X_IRQ_RX_DONE | SX126X_IRQ_HEADER_VALID;
    radio.step(2000);
    CHECK(radio.poll(2001).received && !radio.poll(2002).received);
    // Sending goes to the right network, after a check there.
    CHECK(radio.transmit_other(other, 2010) == r::Start::Started && radio.transmitting());
    CHECK(near(frequency(), steps(906875000)) && bus.last(0x8c)[4] == 60 && bus.amplifier);
    CHECK(radio.step(2020) > 100 && !radio.poll(2020).tx_done);
    bus.irq = SX126X_IRQ_TX_DONE;
    radio.step(2700);
    const auto done = radio.poll(2701);
    CHECK(done.tx_done && done.tx_success && !radio.transmitting() && !bus.amplifier);
    CHECK(radio.transmit(bytes.data(), bytes.size(), 2710) == r::Start::Started);
    CHECK(near(frequency(), steps(915000000)) && bus.registers[0x0740] >> 4 == 5);
    bus.irq = SX126X_IRQ_TX_DONE;
    radio.step(3700);
    CHECK(radio.poll(3700).tx_success);
    other.net = m::Net::MeshCore;
    bus.channel_active = true;
    CHECK(radio.transmit_other(other, 3710) == r::Start::Wait && !radio.transmitting());
    bus.channel_active = false;
    CHECK(radio.step(3720) > 0);
    // A check that never ends is started again, and a chip that stops answering is a fault that
    // still ends what was being sent.
    bus.cad_stuck = true;
    radio.step(3800);
    const auto looks = radio.counts(m::Net::Reaper).looks + radio.counts(m::Net::Meshtastic).looks +
                       radio.counts(m::Net::MeshCore).looks;
    radio.step(3801);
    CHECK(radio.counts(m::Net::Reaper).looks + radio.counts(m::Net::Meshtastic).looks +
              radio.counts(m::Net::MeshCore).looks ==
          looks);
    radio.step(4000);
    CHECK(radio.counts(m::Net::Reaper).looks + radio.counts(m::Net::Meshtastic).looks +
              radio.counts(m::Net::MeshCore).looks ==
          looks + 1);
    CHECK(radio.transmit(bytes.data(), bytes.size(), 5000) == r::Start::Started);
    bus.fail = true;
    radio.step(5001);
    const auto fault = radio.poll(5002);
    CHECK(fault.tx_done && !fault.tx_success && !radio.healthy() && radio.step(5003) == 100);
  } else if (scenario == "settings") {
    CHECK(radio.configure(m::kLongProfile, m::TxLevel::High, false, true, true));
    CHECK(bus.resets == 1 && bus.registers[0x08ac] == 0x96 && (bus.registers[0x08b5] & 1));
    CHECK((bus.registers[0x08d8] & 0x1e) == 0x1e && bus.registers[0x08e7] == 0x38 &&
          !(bus.registers[0x0889] & 4));
    // A setting that never reaches the chip is a fault, not a quiet loss of range.
    for (const std::uint16_t reg : {0x08ac, 0x08b5, 0x08d8, 0x08e7, 0x0889}) {
      Bus lossy;
      lossy.stuck_register = reg;
      r::Radio bad(lossy);
      CHECK(!bad.configure(m::kLongProfile, m::TxLevel::High, false, true, true));
      CHECK(lossy.resets == 2 && !bad.healthy() && lossy.off_called && !lossy.has(0x82));
    }
  } else if (scenario == "quiet") {
    CHECK(radio.configure(m::kLongProfile, m::TxLevel::High, false, true, true));
    radio.poll(1000);
    radio.poll(60999);
    CHECK(bus.resets == 1);
    // After a quiet minute the receiver is set up again, and listens.
    radio.poll(61000);
    CHECK(bus.resets == 2 && radio.healthy() && bus.commands.back()[0] == 0x82);
    CHECK(bus.last(0x8b)[1] == 11 && bus.last(0x8e)[1] == 22 && (bus.registers[0x08b5] & 1));
    // Hearing a frame puts it off.
    bus.incoming = bytes;
    bus.irq = SX126X_IRQ_RX_DONE;
    CHECK(radio.poll(120000).received);
    radio.poll(179999);
    CHECK(bus.resets == 2);
    // It waits for a frame that is arriving, for a transmission, and for the answer to one.
    bus.irq = SX126X_IRQ_HEADER_VALID;
    radio.poll(179999);
    radio.poll(180500);
    CHECK(bus.resets == 2);
    CHECK(radio.transmit(bytes.data(), bytes.size(), 181000) == r::Start::Started);
    radio.poll(181500);
    CHECK(bus.resets == 2 && radio.transmitting());
    bus.irq = SX126X_IRQ_TX_DONE;
    CHECK(radio.poll(182000).tx_success);
    radio.poll(185999);
    CHECK(bus.resets == 2);
    radio.poll(186000);
    CHECK(bus.resets == 3);
    // Off stays off.
    CHECK(radio.configure(m::kLongProfile, m::TxLevel::High, false, false, false));
    radio.poll(200000);
    radio.poll(400000);
    CHECK(bus.resets == 4);
  } else if (scenario == "faults") {
    CHECK(!radio.configure(m::kFastProfile, static_cast<m::TxLevel>(3), false, true, true) &&
          bus.off_called && !bus.has(0x83));
    bus.off_called = false;
    // This board has no boost mode.
    CHECK(!radio.configure(m::kFastProfile, m::TxLevel::High, true, true, true) && bus.off_called &&
          !bus.has(0x83));
    bus.off_called = false;
    CHECK(radio.configure(m::kFastProfile, m::TxLevel::Low, false, true, true));
    CHECK(radio.transmit(bytes.data(), bytes.size(), 0) == r::Start::Started);
    bus.fail = true;
    auto event = radio.poll(1);
    CHECK(event.tx_done && !event.tx_success && !radio.healthy() && bus.off_called);
    CHECK(radio.transmit(bytes.data(), bytes.size(), 2) == r::Start::Fault);
    Bus broken;
    broken.errors = SX126X_ERRORS_PLL_CALIBRATION;
    r::Radio bad(broken);
    CHECK(!bad.configure(m::kFastProfile, m::TxLevel::Low, false, true, false) &&
          broken.off_called && !broken.has(0x83));
  } else
    return 3;
  std::cout << "ok " << scenario << '\n';
}
