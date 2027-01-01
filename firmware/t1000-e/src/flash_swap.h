#pragma once
#include <stdint.h>
#ifdef __cplusplus
extern "C" {
#endif
// Copies `size` bytes of checked firmware from flash address `from` to `to`, where the running
// firmware is, tells the bootloader about it and restarts. Never returns.
void flash_swap(uint32_t to, uint32_t from, uint32_t size);
#ifdef __cplusplus
}
#endif
