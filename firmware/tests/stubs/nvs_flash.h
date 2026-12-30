#pragma once
#include "nvs.h"
esp_err_t nvs_flash_init_partition(const char*);
// No erase API is provided: an accidental erase-on-error fallback fails compilation.
esp_err_t nvs_flash_deinit_partition(const char*);
esp_err_t nvs_flash_erase_partition(const char*);
