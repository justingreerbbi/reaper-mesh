# Heltec WiFi LoRa 32 V4

The WiFi LoRa 32 V3's successor: an ESP32-S3 with 16 MB of flash, the same Semtech SX1262 radio
and 0.96-inch screen, and a front-end amplifier (FEM) between the radio and the antenna. Its USB-C
port is the ESP32-S3's own USB, with no serial bridge. Heltec sells one high-power version for 863–928 MHz;
use it with a 915 MHz antenna.

**Status:** supported, by owner decision (D64). It installs over USB, passes its radio start-up check,
keeps its settings, and exchanges messages with a T-Beam. What has been tested on it is in [Status](../overview/status.md).

| | |
| --- | --- |
| Firmware target | `heltec-v4`, image `heltec-v4-reaper-mesh-v…` |
| Processor | ESP32-S3R2 (2 MB PSRAM, unused), 16 MB flash |
| Radio | Semtech SX1262 with a front-end amplifier: a GC1109 up to hardware 4.2, a KCT8103L on 4.3 |
| Screen | 0.96″ 128 × 64 OLED |
| Battery | Optional LiPo; the screen shows its voltage |
| USB | Native USB (ESP32-S3 USB Serial/JTAG, `0x303a:0x1001`) |
| Install | [Browser installer](../guides/flashing-firmware.md#install-from-your-browser) |

## Using it

- **Buttons:** **PRG** is the main button (see [buttons](../guides/hardware.md#buttons)). RST
  resets the board.
- **Transmit power:** low −9 dBm, medium +5 dBm, high +18 dBm at the radio chip. No boost. By
  Heltec's measurements of hardware 4.3.1 at 915 MHz that is about +4.5, +18 and +28.7 dBm at the
  antenna port. It has not been measured on the owner's unit. High draws about 750 mA from USB while
  transmitting, by Heltec's figures. Never transmit without an antenna. See D67.
- **Battery:** a measured battery-rail voltage and icon; no percentage, as on the V3. See
  [Device screen and buttons](../reference/device-display.md#battery-and-usb-power).
- **Meshtastic and MeshCore:** this is the only board that can use their public channels, from Public. See the
  [guide](../guides/meshtastic-and-meshcore.md).
- **Not used:** the PSRAM and the GNSS and solar connectors.

## Developer details

The V4 keeps the V3's pins for everything else Reaper uses, so its build reuses the V3's button,
LED, battery and screen code and partition layout. The differences are the USB link, the radio bus
and the flash size (D64).

| Property | Value |
| --- | --- |
| USB serial | The ESP32-S3's USB Serial/JTAG (GPIO19 D−, GPIO20 D+), built with `REAPER_USB_SERIAL_JTAG`. There is no UART bridge |
| Radio | As the V3: CS 8, SCK 9, MOSI 10, MISO 11, reset 12, busy 13, DIO1 14, 1.8 V TCXO on DIO3, DIO2 as the RF switch (it drives the amplifier's transmit input, CTX) |
| Front-end amplifier | GPIO7 switches its supply (VFEM_Ctrl) and GPIO2 enables it (CSD), on every version. GPIO46 (GC1109) and GPIO5 (KCT8103L, hardware 4.3) select the amplifier for transmit. GPIO46 stays high, as in Heltec's library. GPIO5 is high only while transmitting, because high while receiving bypasses that module's low-noise amplifier (D66). On the other version each is a free header pin, so do not wire anything to GPIO5 or GPIO46. The radio bus powers the module before releasing the SX1262 from reset, and powers it down whenever the radio stops |
| Transmit cap | `REAPER_SX1262_MAX_DBM=18` in `firmware/heltec-v4/CMakeLists.txt` |
| Screen | SSD1315 (SSD1306-compatible) on I2C (SDA 17, SCL 18, reset 21), powered by Vext (GPIO36, active low) |
| Battery sense | GPIO1 through a 390 kΩ / 100 kΩ divider, gated by GPIO37 (high to read) |
| Status LED | GPIO35 |
| Flash layout | The V3's layout in the first 8 MB of 16 MB: bootloader at `0x0`, partition table `0x8000`, settings `reaper_nvs` `0x9000` (`0x5000`), app slot 0 at `0x10000`, Bluetooth `nvs` `0x210000` (`0x8000`), keys `reaper_keys` `0x218000` (`0x2000`) |
| Radio gate | `firmware/heltec-v4/main/board_profile.hpp`. **Open**: the owner confirmed the development unit's 915 MHz model and antenna (December 29). A board still sends nothing until it has a region, its radio is in Mesh and it has a network |

The USB descriptor (`USB JTAG/serial debug unit`, Espressif) is the same on every board with native USB. It
does not identify a V4, its hardware version or its band. The owner's unit was identified by its
chip (ESP32-S3 with 2 MB embedded PSRAM, 16 MB flash) and the factory image's board name
(`heltec_wifi_lora_32_V4`). Its hardware version, and so which amplifier it has, was not read.
On December 29 the build with the radio gate open was installed with the command-line updater. Its
radio passed the start-up probe with the amplifier powered, receive mode ran, and settings survived a
restart. On December 30 it exchanged Public messages with Meshtastic and MeshCore boards
([D75](../contributing/decisions.md#d75-public-with-meshtastic-and-meshcore)). Its USB link has stopped answering several times, during reconnects and after installs; see
[known hardware quirks](../overview/status.md#known-hardware-quirks).

Sources: Heltec's [V4 product page](https://heltec.org/project/wifi-lora-32-v4/), the
[V4.2.0 and V4.3.1 datasheets, V4.2 and V4.3 schematics and GC1109 datasheet](https://resource.heltec.cn/download/WiFi_LoRa_32_V4/),
and the pin definitions (`src/driver/board-config.h`), front-end control (`src/radio/radio.c`) and
power conversion (`src/driver/sx126x.c`) in Heltec's
[Heltec_ESP32 library](https://github.com/HelTecAutomation/Heltec_ESP32). That code was read for
pin numbers and levels only; none was copied.
