cmake_minimum_required(VERSION 3.16)
set(IDF_TARGET esp32s3)
# The V4's USB-C port is the ESP32-S3's own USB Serial/JTAG, with no serial bridge, and its SX1262
# feeds a front-end amplifier, so the chip's setting is capped well below +22 dBm (D64).
add_compile_definitions(REAPER_HELTEC_V4=1 REAPER_USB_SERIAL_JTAG=1 REAPER_SX1262_MAX_DBM=9)
# tools/build-firmware.sh sets this for the desk relay test build only.
if(REAPER_TEST_RELAYED_ONLY)
  add_compile_definitions(REAPER_TEST_RELAYED_ONLY=1)
endif()
set(EXTRA_COMPONENT_DIRS "${CMAKE_CURRENT_LIST_DIR}/../components/reaper_protocol" "${CMAKE_CURRENT_LIST_DIR}/../components/reaper_device" "${CMAKE_CURRENT_LIST_DIR}/../components/reaper_crypto" "${CMAKE_CURRENT_LIST_DIR}/../components/reaper_mesh" "${CMAKE_CURRENT_LIST_DIR}/../components/reaper_radio")
set(COMPONENTS main)
include($ENV{IDF_PATH}/tools/cmake/project.cmake)
project(reaper_mesh_usb VERSION 0.0.1)
