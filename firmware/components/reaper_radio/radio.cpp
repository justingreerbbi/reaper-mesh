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
sx126x_pkt_params_lora_t packet(std::uint8_t size) {
  return {8, SX126X_LORA_PKT_EXPLICIT, size, true, false};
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
  const auto params = packet(mesh::kMaxPacketBytes);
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
  channel_.configure(profile);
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
  const auto profile = profile_;
  const auto level = level_;
  const sx126x_pa_cfg_params_t pa{4, 7, 0, 1};
  // Low data rate optimization is for symbols of 16 ms or more; the longest here is 4 ms.
  const bool fast = profile == mesh::kFastProfile;
  const sx126x_mod_params_lora_t modulation{fast ? SX126X_LORA_SF7 : SX126X_LORA_SF11,
                                            SX126X_LORA_BW_500, SX126X_LORA_CR_4_5, 0};
  // Semtech's detection thresholds for two symbols at 500 kHz.
  const sx126x_cad_params_t activity{SX126X_CAD_02_SYMB, std::uint8_t(fast ? 25 : 33), 10,
                                     SX126X_CAD_ONLY, 0};
  const auto params = packet(mesh::kMaxPacketBytes);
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
      !check(sx126x_set_dio3_as_tcxo_ctrl(&bus_, SX126X_TCXO_CTRL_1_8V, 320)) ||
      !check(sx126x_cal(&bus_, SX126X_CAL_ALL)) || !check(sx126x_cal_img_in_mhz(&bus_, 902, 928)))
    return false;
  bus_.pause(kCalibrationMs);
  std::uint8_t patch = 0;
  if (!check(sx126x_set_pkt_type(&bus_, SX126X_PKT_TYPE_LORA)) ||
      !check(sx126x_set_rf_freq(&bus_, mesh::radio_profile(profile).frequency_hz)) ||
      !check(sx126x_set_buffer_base_address(&bus_, 0, 0)) ||
      !check(sx126x_set_pa_cfg(&bus_, &pa)) || !check(sx126x_cfg_tx_clamp(&bus_)) ||
      !check(sx126x_set_ocp_value(&bus_, 0x38)) ||
      !check(sx126x_set_tx_params(&bus_, dbm(level), SX126X_RAMP_200_US)) ||
      !check(sx126x_set_lora_mod_params(&bus_, &modulation)) ||
      !check(sx126x_set_lora_pkt_params(&bus_, &params)) ||
      !check(sx126x_set_cad_params(&bus_, &activity)) ||
      !check(sx126x_set_lora_sync_word(&bus_, 0x52)) ||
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
  return true;
}
// Automatic gain that a strong signal has pushed low can stay there, and going back to receive does
// not free it. A reset does. The board hears nothing for about 100 ms of each quiet minute.
void Radio::refresh(std::uint64_t now) {
  if (!timed_) {
    timed_ = true;
    heard_ = now;
    sent_ = 0;
  }
  if (!receive_ || transmitting_ || now < heard_ + kQuietMs || channel_.waiting(now) ||
      (sent_ && now < sent_ + kAnswerMs))
    return;
  heard_ = now;
  start();
}
bool Radio::channel_busy(std::uint64_t now) {
  if (!check(sx126x_set_standby(&bus_, SX126X_STANDBY_CFG_RC)) ||
      !check(sx126x_clear_irq_status(&bus_, SX126X_IRQ_ALL)) || !check(sx126x_set_cad(&bus_)))
    return true;
  for (std::uint32_t waited = 0; waited < channel_.limit_ms(); waited += 2) {
    bus_.pause(2);
    sx126x_irq_mask_t irq = 0;
    if (!check(sx126x_get_and_clear_irq_status(&bus_, &irq)))
      return true;
    if (!(irq & SX126X_IRQ_CAD_DONE))
      continue;
    if (!(irq & SX126X_IRQ_CAD_DETECTED))
      break;
    if (!channel_.found(now))
      return false;
    listen();
    return true;
  }
  channel_.quiet();
  return false;
}
Start Radio::transmit(const std::uint8_t* bytes, std::size_t size, std::uint64_t now) {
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
  const auto params = packet(size);
  if (!check(sx126x_set_standby(&bus_, SX126X_STANDBY_CFG_RC)) ||
      !check(sx126x_set_lora_pkt_params(&bus_, &params)) ||
      !check(sx126x_write_buffer(&bus_, 0, bytes, size)) ||
      !check(sx126x_clear_irq_status(&bus_, SX126X_IRQ_ALL)))
    return Start::Fault;
  bus_.transmitting(true);
  if (!check(sx126x_set_tx(&bus_, timeout)))
    return Start::Fault;
  transmitting_ = true;
  deadline_ = now + timeout + 100;
  return Start::Started;
}
Event Radio::poll(std::uint64_t now) {
  Event event{};
  if (!healthy_)
    return event;
  sx126x_irq_mask_t irq = 0;
  const bool was_transmitting = transmitting_;
  if (!check(sx126x_get_and_clear_irq_status(&bus_, &irq))) {
    event.tx_done = was_transmitting;
    return event;
  }
  if (transmitting_ && (irq & (SX126X_IRQ_TX_DONE | SX126X_IRQ_TIMEOUT) || now >= deadline_)) {
    event.tx_done = true;
    event.tx_success = (irq & SX126X_IRQ_TX_DONE) && !(irq & SX126X_IRQ_TIMEOUT) && now < deadline_;
    transmitting_ = false;
    sent_ = now;
    bus_.transmitting(false);
    if (receive_)
      listen();
  } else if (!transmitting_) {
    if (irq & SX126X_IRQ_PREAMBLE_DETECTED)
      channel_.preamble(now);
    if (irq & SX126X_IRQ_HEADER_VALID)
      channel_.header(now);
    if (irq & (SX126X_IRQ_RX_DONE | SX126X_IRQ_CRC_ERROR | SX126X_IRQ_HEADER_ERROR))
      channel_.received();
  }
  if (!was_transmitting && (irq & SX126X_IRQ_RX_DONE) &&
      !(irq & (SX126X_IRQ_CRC_ERROR | SX126X_IRQ_HEADER_ERROR))) {
    sx126x_rx_buffer_status_t buffer{};
    if (check(sx126x_get_rx_buffer_status(&bus_, &buffer)) &&
        buffer.pld_len_in_bytes >= mesh::kMinFrameBytes &&
        buffer.pld_len_in_bytes <= mesh::kMaxPacketBytes &&
        check(sx126x_read_buffer(&bus_, buffer.buffer_start_pointer, event.bytes.data(),
                                 buffer.pld_len_in_bytes))) {
      if (mesh::valid_frame_layout(event.bytes.data(), buffer.pld_len_in_bytes)) {
        event.size = buffer.pld_len_in_bytes;
        event.received = true;
        heard_ = now;
        event.signal = signal();
      }
    }
  }
  if (healthy_)
    refresh(now);
  return event;
}
}  // namespace reaper::radio
