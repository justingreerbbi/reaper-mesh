// The last step of a wireless update on the nRF52840 boards (D91). It erases the firmware it was
// called from, so all of it runs from RAM, touches the chip's registers directly and calls nothing.
// tools/nrf-package.py checks that in every build.
#include "flash_swap.h"
#include <cmsis_core.h>
#include <zephyr/toolchain.h>
#include <soc.h>

#define PAGE 4096u
// The Adafruit bootloader's settings page (bootloader_settings_t). Word 0 is the state of the
// firmware and its CRC, where a CRC of 0 means it is not checked. Word 2 is its size.
#define SETTINGS 0x000ff000u
#define FIRMWARE_INVALID 0x000000ffu
#define FIRMWARE_VALID 0x00000001u

#define WAIT_READY()                                 \
  do {                                               \
  } while (NRF_NVMC->READY == NVMC_READY_READY_Busy)
#define MODE(mode)                                                 \
  do {                                                             \
    NRF_NVMC->CONFIG = (mode) << NVMC_CONFIG_WEN_Pos;              \
    WAIT_READY();                                                  \
    __ISB();                                                       \
  } while (0)
#define ERASE(address)                \
  do {                                \
    MODE(NVMC_CONFIG_WEN_Een);        \
    NRF_NVMC->ERASEPAGE = (address);  \
    WAIT_READY();                     \
  } while (0)
#define WRITE(address, value)                     \
  do {                                            \
    *(volatile uint32_t*)(address) = (value);     \
    WAIT_READY();                                 \
  } while (0)

__ramfunc void flash_swap(uint32_t to, uint32_t from, uint32_t size) {
  __disable_irq();
  __DSB();
  __ISB();
  // Interrupts stay off, so nothing of the old firmware runs again. Without the MPU the default
  // memory map applies, which lets this run from RAM and write flash.
  MPU->CTRL = 0;
  __DSB();
  __ISB();
  // Until the copy is whole, a restart must stop in the bootloader, not start half a firmware. An
  // erased page is not enough: newer bootloaders take that for firmware put there by a debugger.
  ERASE(SETTINGS);
  MODE(NVMC_CONFIG_WEN_Wen);
  WRITE(SETTINGS, FIRMWARE_INVALID);
  WRITE(SETTINGS + 4, 0x000000ffu);
  WRITE(SETTINGS + 8, size);
  WRITE(SETTINGS + 12, 0);
  WRITE(SETTINGS + 16, 0);
  WRITE(SETTINGS + 20, 0);
  WRITE(SETTINGS + 24, 0);
  uint32_t good = 1;
  for (uint32_t page = 0; good && page < size; page += PAGE) {
    good = 0;
    for (uint32_t attempt = 0; !good && attempt < 3; ++attempt) {
      ERASE(to + page);
      MODE(NVMC_CONFIG_WEN_Wen);
      for (uint32_t at = page; at < page + PAGE; at += 4)
        WRITE(to + at, *(volatile const uint32_t*)(from + at));
      good = 1;
      for (uint32_t at = page; at < page + PAGE; at += 4)
        if (*(volatile const uint32_t*)(to + at) != *(volatile const uint32_t*)(from + at))
          good = 0;
    }
  }
  // Clears bits only, so the settings need no second erase.
  if (good)
    WRITE(SETTINGS, FIRMWARE_VALID);
  MODE(NVMC_CONFIG_WEN_Ren);
  __DSB();
  SCB->AIRCR = (0x5fau << SCB_AIRCR_VECTKEY_Pos) | SCB_AIRCR_SYSRESETREQ_Msk;
  __DSB();
  for (;;) {
  }
}
