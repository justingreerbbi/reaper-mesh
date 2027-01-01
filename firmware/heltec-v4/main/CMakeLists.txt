# The WiFi LoRa 32 V4 keeps the V3's PRG button, battery sense, LED, Vext and OLED pins, so it reuses
# those board files. Its own files are the profile and the radio bus, which also powers the radio's
# front-end amplifier.
set(app "${CMAKE_CURRENT_LIST_DIR}/../../app")
set(heltec "${CMAKE_CURRENT_LIST_DIR}/../../heltec-v3/main")
idf_component_register(
  SRCS "${app}/main.cpp" "${app}/nvs_storage.cpp" "${app}/key_partition.cpp" "${app}/ota_update.cpp" "${app}/mesh_service.cpp" "${app}/shared_radio.cpp"
       "${app}/status_display.cpp" "${app}/device_ui.cpp" "${app}/ble_link.cpp"
       "${heltec}/status_display.cpp" "radio_bus.cpp" "${heltec}/board_input.cpp"
       "${heltec}/board_power.cpp" "${heltec}/board_led.cpp"
  INCLUDE_DIRS "." "${app}"
  REQUIRES bt app_update esp_partition reaper_device reaper_radio esp_driver_spi nvs_flash esp_driver_uart esp_driver_gpio
           esp_driver_i2c esp_driver_usb_serial_jtag esp_hw_support bootloader_support esp_system esp_timer
           esp_adc)
