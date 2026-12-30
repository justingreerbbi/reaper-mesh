#include "reaper/radio.hpp"
#include "sx126x.h"
namespace reaper::radio {
namespace {
// Undocumented. Bit 0 improves reception, on Semtech's advice to Heltec, and calibration clears it.
constexpr std::uint16_t kReceivePatch = 0x08b5;
// The image calibration goes on after the chip reports ready, and register writes made during it
// are lost.
constexpr std::uint32_t kCalibrationMs = 50;
// With nothing heard for this long, the receiver's automatic gain may be stuck low.
constexpr std::uint64_t kQuietMs = 60000;
// Leaves time for the answer to a frame this board just sent.
constexpr std::uint64_t kAnswerMs = 4000;
sx126x_pkt_params_lora_t packet(const mesh::RegionalProfile& p, std::uint8_t size) {
  return {p.preamble, SX126X_LORA_PKT_EXPLICIT, size, true, false};
}
// Low data rate optimization is for symbols of 16 ms or more; the longest here is 8 ms.
sx126x_mod_params_lora_t modulation(const mesh::RegionalProfile& p) {
  return {p.spreading_factor == 7 ? SX126X_LORA_SF7 : SX126X_LORA_SF11,
          p.bandwidth_hz == 62500    ? SX126X_LORA_BW_062
          : p.bandwidth_hz == 250000 ? SX126X_LORA_BW_250
                                     : SX126X_LORA_BW_500,
          SX126X_LORA_CR_4_5, 0};
}
// Semtech's detection thresholds for two symbols, which depend on both rate and bandwidth. At
// MeshCore's rate two symbols are too few, so it uses four.
sx126x_cad_params_t activity(const mesh::RegionalProfile& p, bool receive, std::uint32_t timeout) {
  const bool narrow = p.bandwidth_hz == 62500;
  const auto peak = p.spreading_factor == 7    ? (narrow ? 22 : 25)
                    : p.bandwidth_hz == 250000 ? 27
                                               : 33;
  return {narrow ? SX126X_CAD_04_SYMB : SX126X_CAD_02_SYMB, static_cast<std::uint8_t>(peak), 10,
          receive ? SX126X_CAD_RX : SX126X_CAD_ONLY, timeout};
}
// The oscillator's start-up time, in steps of 15.625 us. Every channel check starts it again, so a
// radio that shares its time cannot afford the usual margin.
constexpr std::uint32_t kOscillatorSteps = 320, kSharedOscillatorSteps = 64;
constexpr std::uint32_t symbol_us(const mesh::RegionalProfile& p) {
  return static_cast<std::uint32_t>((std::uint64_t(1) << p.spreading_factor) * 1000000 /
                                    p.bandwidth_hz);
}
// From a signal in the preamble to the end of the header.
constexpr std::uint32_t header_ms(const mesh::RegionalProfile& p) {
  return ((p.preamble + 14u) * symbol_us(p) + 999) / 1000;
}
constexpr mesh::Net after(mesh::Net net) {
  return static_cast<mesh::Net>((static_cast<unsigned>(net) + 1) % mesh::kNetCount);
}
}  // namespace
bool Radio::check(int status) {
  if (status == SX126X_STATUS_OK)
    return true;
  stop();
  return false;
}
void Radio::stop() {
  bus_.off();
  healthy_ = receive_ = allow_tx_ = transmitting_ = false;
  phase_ = Phase::Idle;
  event_count_ = other_count_ = 0;
}
// Below the noise, only the estimate made after despreading follows the frame itself.
mesh::Signal Radio::signal() {
  sx126x_pkt_status_lora_t status{};
  if (!check(sx126x_get_lora_pkt_status(&bus_, &status)))
    return {};
  return mesh::make_signal(
      status.snr_pkt_in_db < 0 ? status.signal_rssi_pkt_in_dbm : status.rssi_pkt_in_dbm,
      status.snr_pkt_in_db * 4);
}
bool Radio::listen() {
  bus_.transmitting(false);
  if (sharing()) {
    phase_ = Phase::Idle;  // The next step starts looking.
    return true;
  }
  const auto params = packet(on_air(mesh::Net::Reaper), mesh::kMaxPacketBytes);
  return check(sx126x_set_lora_pkt_params(&bus_, &params)) &&
         check(sx126x_set_rx_with_timeout_in_rtc_step(&bus_, SX126X_RX_CONTINUOUS));
}
bool Radio::configure(std::uint8_t profile, mesh::TxLevel level, bool boost, bool receive,
                      bool transmit) {
  healthy_ = receive_ = allow_tx_ = transmitting_ = false;
  if (boost || level > mesh::TxLevel::High || !mesh::valid_profile(profile)) {
    stop();
    return false;
  }
  profile_ = profile;
  level_ = level;
  channel(mesh::Net::Reaper).configure(profile);
  for (const auto net : {mesh::Net::Meshtastic, mesh::Net::MeshCore})
    channel(net).configure(mesh::net_profile(net));
  phase_ = Phase::Idle;
  net_ = mesh::Net::Reaper;
  counts_ = {};
  event_count_ = other_count_ = 0;
  budget_.boost(false);
  receive_ = receive;
  allow_tx_ = transmit && receive;
  timed_ = false;
  return start();
}
// A setting that did not reach the chip costs range without any other sign, so what was written is
// read back.
bool Radio::settled() {
  const auto matches = [this](std::uint16_t reg, std::uint8_t mask, std::uint8_t value) {
    std::uint8_t actual = 0;
    return sx126x_read_register(&bus_, reg, &actual, 1) == SX126X_STATUS_OK &&
           (actual & mask) == value;
  };
  return matches(0x08ac, 0xff, 0x96) &&      // Boosted receive gain.
         matches(kReceivePatch, 0x01, 1) &&  //
         matches(0x08d8, 0x1e, 0x1e) &&      // Transmit clamp workaround.
         matches(0x0889, 0x04, 0) &&         // 500 kHz modulation workaround.
         matches(0x08e7, 0xff, 0x38);        // Current limit, 140 mA.
}
// Resets the chip and sets it up from nothing, twice if the first try fails.
bool Radio::start() {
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
bool Radio::setup() {
  const auto level = level_;
  const bool share = share_ && profile_ == mesh::kLongProfile;
  const sx126x_pa_cfg_params_t pa{4, 7, 0, 1};
  sx126x_chip_status_t status{};
  sx126x_errors_mask_t errors = 0;
  const auto irq = SX126X_IRQ_TX_DONE | SX126X_IRQ_RX_DONE | SX126X_IRQ_CRC_ERROR |
                   SX126X_IRQ_HEADER_ERROR | SX126X_IRQ_TIMEOUT | SX126X_IRQ_PREAMBLE_DETECTED |
                   SX126X_IRQ_HEADER_VALID | SX126X_IRQ_CAD_DONE | SX126X_IRQ_CAD_DETECTED;
  if (!check(sx126x_reset(&bus_)) || !check(sx126x_set_standby(&bus_, SX126X_STANDBY_CFG_RC)) ||
      !check(sx126x_get_status(&bus_, &status)))
    return false;
  chip_mode_ = status.chip_mode;
  command_status_ = status.cmd_status;
  if (status.chip_mode != SX126X_CHIP_MODE_STBY_RC ||
      status.cmd_status == SX126X_CMD_STATUS_CMD_TIMEOUT ||
      status.cmd_status == SX126X_CMD_STATUS_CMD_PROCESS_ERROR ||
      status.cmd_status == SX126X_CMD_STATUS_CMD_EXEC_FAILURE) {
    stop();
    return false;
  }
  if (!check(sx126x_clear_device_errors(&bus_)) ||
      !check(sx126x_set_reg_mode(&bus_, SX126X_REG_MODE_DCDC)) ||
      !check(sx126x_set_dio3_as_tcxo_ctrl(&bus_, SX126X_TCXO_CTRL_1_8V, kOscillatorSteps)) ||
      !check(sx126x_cal(&bus_, SX126X_CAL_ALL)) || !check(sx126x_cal_img_in_mhz(&bus_, 902, 928)))
    return false;
  bus_.pause(kCalibrationMs);
  std::uint8_t patch = 0;
  if (!check(sx126x_set_pkt_type(&bus_, SX126X_PKT_TYPE_LORA)) ||
      !check(sx126x_set_buffer_base_address(&bus_, 0, 0)) ||
      !check(sx126x_set_pa_cfg(&bus_, &pa)) || !check(sx126x_cfg_tx_clamp(&bus_)) ||
      !check(sx126x_set_ocp_value(&bus_, 0x38)) ||
      !check(sx126x_set_tx_params(&bus_, dbm(level), SX126X_RAMP_200_US)) ||
      !tune(mesh::Net::Reaper) ||
      // Best sensitivity, for about 0.6 mA more while receiving. Reset clears it.
      !check(sx126x_cfg_rx_boosted(&bus_, true)) ||
      !check(sx126x_read_register(&bus_, kReceivePatch, &patch, 1)))
    return false;
  patch |= 1;
  if (!check(sx126x_write_register(&bus_, kReceivePatch, &patch, 1)) ||
      !check(sx126x_set_dio2_as_rf_sw_ctrl(&bus_, true)) ||
      !check(sx126x_set_dio_irq_params(&bus_, irq, irq, 0, 0)) ||
      !check(sx126x_clear_irq_status(&bus_, SX126X_IRQ_ALL)) ||
      !check(sx126x_set_rx_tx_fallback_mode(&bus_, SX126X_FALLBACK_STDBY_RC)) ||
      !check(sx126x_get_device_errors(&bus_, &errors)))
    return false;
  errors_ = errors;
  if (errors || !settled()) {
    stop();
    return false;
  }
  return !share ||
         check(sx126x_set_dio3_as_tcxo_ctrl(&bus_, SX126X_TCXO_CTRL_1_8V, kSharedOscillatorSteps));
}
// Points the chip at one network, ready for a channel check that ends there.
bool Radio::tune(mesh::Net net) {
  const auto& p = on_air(net);
  const auto rate = modulation(p);
  const auto params =
      packet(p, net == mesh::Net::Reaper ? mesh::kMaxPacketBytes : mesh::kMaxOtherBytes);
  const auto checking = activity(p, false, 0);
  net_ = net;
  return check(sx126x_set_rf_freq(&bus_, p.frequency_hz)) &&
         check(sx126x_set_lora_mod_params(&bus_, &rate)) &&
         check(sx126x_set_lora_pkt_params(&bus_, &params)) &&
         check(sx126x_set_cad_params(&bus_, &checking)) &&
         check(sx126x_set_lora_sync_word(&bus_, p.sync_word));
}
// Automatic gain that a strong signal has pushed low can stay there, and going back to receive does
// not free it. A reset does. The board hears nothing for about 100 ms of each quiet minute.
void Radio::refresh(std::uint64_t now) {
  if (!timed_) {
    timed_ = true;
    heard_ = now;
    sent_ = 0;
  }
  if (!receive_ || transmitting_ || now < heard_ + kQuietMs ||
      channel(mesh::Net::Reaper).waiting(now) || phase_ == Phase::Receive ||
      (sent_ && now < sent_ + kAnswerMs))
    return;
  heard_ = now;
  start();
}
bool Radio::channel_busy(mesh::Net net, std::uint64_t now) {
  auto& channel = this->channel(net);
  if (!check(sx126x_set_standby(&bus_, SX126X_STANDBY_CFG_RC)) || (sharing() && !tune(net)) ||
      !check(sx126x_clear_irq_status(&bus_, SX126X_IRQ_ALL)) || !check(sx126x_set_cad(&bus_)))
    return true;
  for (std::uint32_t waited = 0; waited < channel.limit_ms(); waited += 2) {
    bus_.pause(2);
    sx126x_irq_mask_t irq = 0;
    if (!check(sx126x_get_and_clear_irq_status(&bus_, &irq)))
      return true;
    if (!(irq & SX126X_IRQ_CAD_DONE))
      continue;
    if (!(irq & SX126X_IRQ_CAD_DETECTED))
      break;
    if (!channel.found(now))
      return false;
    listen();
    return true;
  }
  channel.quiet();
  return false;
}
Start Radio::transmit(const std::uint8_t* bytes, std::size_t size, std::uint64_t now) {
  if (healthy_ && (!allow_tx_ || !mesh::valid_frame_layout(bytes, size)))
    return Start::Rejected;
  return send(mesh::Net::Reaper, bytes, size, now);
}
Start Radio::transmit_other(const mesh::OtherFrame& frame, std::uint64_t now) {
  if (healthy_ && (!allow_tx_ || !sharing() || frame.net == mesh::Net::Reaper || !frame.size ||
                   frame.size > frame.bytes.size()))
    return Start::Rejected;
  return send(frame.net, frame.bytes.data(), frame.size, now);
}
Start Radio::send(mesh::Net net, const std::uint8_t* bytes, std::size_t size, std::uint64_t now) {
  if (!healthy_)
    return Start::Fault;
  // A frame that is arriving, on any network, is not cut off.
  if (transmitting_ || phase_ == Phase::Receive)
    return Start::Wait;
  if (channel(net).waiting(now) || budget_.wait_ms(now, cost(size, net)))
    return Start::Wait;
  if (channel_busy(net, now))
    return healthy_ ? Start::Wait : Start::Fault;
  // Past the check, so nothing below waits.
  if (!budget_.reserve(now, cost(size, net))) {
    listen();
    return Start::Wait;
  }
  const auto timeout = mesh::airtime_ms(size, on_air(net)) + 900;
  const auto params = packet(on_air(net), size);
  if (!check(sx126x_set_standby(&bus_, SX126X_STANDBY_CFG_RC)) ||
      !check(sx126x_set_lora_pkt_params(&bus_, &params)) ||
      !check(sx126x_write_buffer(&bus_, 0, bytes, size)) ||
      !check(sx126x_clear_irq_status(&bus_, SX126X_IRQ_ALL)))
    return Start::Fault;
  bus_.transmitting(true);
  if (!check(sx126x_set_tx(&bus_, timeout)))
    return Start::Fault;
  phase_ = Phase::Idle;
  transmitting_ = true;
  deadline_ = now + timeout + 100;
  return Start::Started;
}
void Radio::finish_tx(std::uint16_t irq, std::uint64_t now, Event& event) {
  event.tx_done = true;
  event.tx_success = (irq & SX126X_IRQ_TX_DONE) && !(irq & SX126X_IRQ_TIMEOUT) && now < deadline_;
  transmitting_ = false;
  sent_ = now;
  bus_.transmitting(false);
  if (receive_)
    listen();
}
// Reads a Reaper Mesh frame the chip has received. Anything else is noise.
bool Radio::read_frame(Event& event) {
  sx126x_rx_buffer_status_t buffer{};
  if (!check(sx126x_get_rx_buffer_status(&bus_, &buffer)) ||
      buffer.pld_len_in_bytes < mesh::kMinFrameBytes ||
      buffer.pld_len_in_bytes > mesh::kMaxPacketBytes ||
      !check(sx126x_read_buffer(&bus_, buffer.buffer_start_pointer, event.bytes.data(),
                                buffer.pld_len_in_bytes)) ||
      !mesh::valid_frame_layout(event.bytes.data(), buffer.pld_len_in_bytes))
    return false;
  event.size = buffer.pld_len_in_bytes;
  event.received = true;
  event.signal = signal();
  return true;
}
Event Radio::poll(std::uint64_t now) {
  Event event{};
  if (event_count_) {
    event = events_[0];
    for (std::size_t i = 1; i < event_count_; ++i)
      events_[i - 1] = events_[i];
    --event_count_;
    return event;
  }
  if (!healthy_ || sharing())
    return event;
  sx126x_irq_mask_t irq = 0;
  auto& channel = this->channel(mesh::Net::Reaper);
  const bool was_transmitting = transmitting_;
  if (!check(sx126x_get_and_clear_irq_status(&bus_, &irq))) {
    event.tx_done = was_transmitting;
    return event;
  }
  if (transmitting_ && (irq & (SX126X_IRQ_TX_DONE | SX126X_IRQ_TIMEOUT) || now >= deadline_)) {
    finish_tx(irq, now, event);
  } else if (!transmitting_) {
    if (irq & SX126X_IRQ_PREAMBLE_DETECTED)
      channel.preamble(now);
    if (irq & SX126X_IRQ_HEADER_VALID)
      channel.header(now);
    if (irq & (SX126X_IRQ_RX_DONE | SX126X_IRQ_CRC_ERROR | SX126X_IRQ_HEADER_ERROR))
      channel.received();
  }
  if (!was_transmitting && (irq & SX126X_IRQ_RX_DONE) &&
      !(irq & (SX126X_IRQ_CRC_ERROR | SX126X_IRQ_HEADER_ERROR)) && read_frame(event))
    heard_ = now;
  if (healthy_)
    refresh(now);
  return event;
}
bool Radio::take_other(mesh::OtherFrame& frame) {
  if (!other_count_)
    return false;
  frame = others_[0];
  for (std::size_t i = 1; i < other_count_; ++i)
    others_[i - 1] = others_[i];
  --other_count_;
  return true;
}
// Starts a channel check. On a signal the chip goes on to receive by itself, for as long as the
// rest of a preamble and a header can take.
void Radio::look(mesh::Net net, std::uint64_t now) {
  const auto& p = on_air(net);
  const auto checking = activity(p, true, header_ms(p) * 64);
  bus_.transmitting(false);
  if (!check(sx126x_set_standby(&bus_, SX126X_STANDBY_CFG_RC)) || !tune(net) ||
      !check(sx126x_set_cad_params(&bus_, &checking)) ||
      !check(sx126x_clear_irq_status(&bus_, SX126X_IRQ_ALL)) || !check(sx126x_set_cad(&bus_)))
    return;
  ++counts_[static_cast<std::size_t>(net)].looks;
  phase_ = Phase::Look;
  header_ = false;
  phase_until_ = now + channel(net).limit_ms();
}
void Radio::receive_shared(std::uint64_t now) {
  if (net_ == mesh::Net::Reaper) {
    Event event{};
    if (event_count_ < events_.size() && read_frame(event)) {
      heard_ = now;
      ++counts_[0].frames;
      events_[event_count_++] = event;
    }
    return;
  }
  sx126x_rx_buffer_status_t buffer{};
  if (other_count_ == others_.size() || !check(sx126x_get_rx_buffer_status(&bus_, &buffer)) ||
      !buffer.pld_len_in_bytes)
    return;
  auto& frame = others_[other_count_];
  frame = {};
  frame.net = net_;
  if (!check(sx126x_read_buffer(&bus_, buffer.buffer_start_pointer, frame.bytes.data(),
                                buffer.pld_len_in_bytes)))
    return;
  frame.size = buffer.pld_len_in_bytes;
  heard_ = now;
  ++counts_[static_cast<std::size_t>(net_)].frames;
  ++other_count_;
}
std::uint32_t Radio::step(std::uint64_t now) {
  constexpr std::uint32_t kNothing = 100;
  if (!healthy_ || !sharing())
    return kNothing;
  const auto left = [&](std::uint64_t until) {
    return static_cast<std::uint32_t>(until > now ? until - now : 1);
  };
  sx126x_irq_mask_t irq = 0;
  const bool was_transmitting = transmitting_;
  if (!check(sx126x_get_and_clear_irq_status(&bus_, &irq))) {
    if (was_transmitting) {
      events_[0] = {};
      events_[0].tx_done = true;
      event_count_ = 1;
    }
    return kNothing;
  }
  if (transmitting_) {
    if (!(irq & (SX126X_IRQ_TX_DONE | SX126X_IRQ_TIMEOUT)) && now < deadline_)
      return left(deadline_);
    // The result of sending always has a place: without one, its sender would wait forever.
    if (event_count_ == events_.size())
      --event_count_;
    events_[event_count_] = {};
    finish_tx(irq, now, events_[event_count_++]);
  }
  auto& count = counts_[static_cast<std::size_t>(net_)];
  if (phase_ == Phase::Look) {
    if (irq & SX126X_IRQ_CAD_DETECTED) {
      ++count.hits;
      phase_ = Phase::Receive;
      phase_until_ = now + header_ms(on_air(net_)) + 10;
    } else if (!(irq & SX126X_IRQ_CAD_DONE) && now < phase_until_) {
      return left(phase_until_);
    }
  }
  if (phase_ == Phase::Receive) {
    if ((irq & SX126X_IRQ_HEADER_VALID) && !header_) {
      header_ = true;
      phase_until_ = now + mesh::airtime_ms(mesh::kMaxOtherBytes, on_air(net_)) + 20;
    }
    const bool failed = irq & (SX126X_IRQ_CRC_ERROR | SX126X_IRQ_HEADER_ERROR | SX126X_IRQ_TIMEOUT);
    if (!(irq & SX126X_IRQ_RX_DONE) && !failed && now < phase_until_)
      return left(phase_until_);
    if ((irq & SX126X_IRQ_RX_DONE) && !failed)
      receive_shared(now);
    else if (!header_)
      ++count.empty;
    phase_ = Phase::Idle;
  }
  if (healthy_)
    refresh(now);
  if (healthy_)
    look(after(net_), now);
  return healthy_ ? left(phase_until_) : kNothing;
}
}  // namespace reaper::radio
