// The RAK4631's LED, behind the shared board interfaces in app/. The WisBlock core has no user
// button (only reset), so the button gestures never fire; Bluetooth pairing opens from the portal
// over USB. The battery input is not read yet: its divider has not been checked against a meter,
// and no reading is invented (see AI.md).
#include "board_input.hpp"
#include "board_led.hpp"
#include "board_power.hpp"
#include <zephyr/drivers/gpio.h>
namespace {
const gpio_dt_spec led = GPIO_DT_SPEC_GET(DT_ALIAS(led0), gpios);
bool led_ok = false;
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

Battery BoardPower::read(std::uint64_t) {
  return last_;
}
