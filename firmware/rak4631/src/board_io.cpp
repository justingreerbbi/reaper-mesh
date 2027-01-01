// The RAK4631's LED, behind the shared board interfaces in app/. The WisBlock core has no user
// button (only reset), so the button gestures never fire; Bluetooth pairing opens from the portal
// over USB.
#include "board_input.hpp"
#include "board_led.hpp"
#include "board_power.hpp"
#include <zephyr/drivers/adc.h>
#include <zephyr/drivers/gpio.h>
namespace {
const gpio_dt_spec led = GPIO_DT_SPEC_GET(DT_ALIAS(led0), gpios);
const adc_dt_spec battery = ADC_DT_SPEC_GET(DT_PATH(zephyr_user));
bool led_ok = false, adc_started = false, adc_ok = false;
}  // namespace

void BoardInput::begin() {}
bool BoardInput::main_pressed() const {
  return false;
}
bool BoardInput::take_next_page(std::uint64_t) {
  return false;
}

void BoardLed::begin() {
  led_ok = gpio_is_ready_dt(&led) && gpio_pin_configure_dt(&led, GPIO_OUTPUT_INACTIVE) == 0;
}
void BoardLed::set(bool on) {
  if (led_ok && on != on_ && gpio_pin_set_dt(&led, on ? 1 : 0) == 0)
    on_ = on;
}

// Voltage only: whatever feeds the base board's battery connector, which is the battery itself only
// when nothing regulates it on the way. RAKwireless's example uses 1.73 for the divider, and notes
// that it depends on the board. Not checked against a meter here yet.
Battery BoardPower::read(std::uint64_t now) {
  if (now < next_poll_)
    return last_;
  next_poll_ = now + 2000;
  if (!adc_started) {
    adc_started = true;
    adc_ok = adc_is_ready_dt(&battery) && adc_channel_setup_dt(&battery) == 0;
  }
  last_.millivolts = -1;
  std::int16_t sample = 0;
  adc_sequence sequence{};
  sequence.buffer = &sample;
  sequence.buffer_size = sizeof(sample);
  if (adc_ok && adc_sequence_init_dt(&battery, &sequence) == 0 &&
      adc_read_dt(&battery, &sequence) == 0) {
    std::int32_t millivolts = sample < 0 ? 0 : sample;
    // A lithium cell is never this low, so it is an empty connector.
    if (adc_raw_to_millivolts_dt(&battery, &millivolts) == 0 && millivolts * 173 / 100 >= 2500)
      last_.millivolts = static_cast<int>(millivolts * 173 / 100);
  }
  return last_;
}
