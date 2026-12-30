cmake_minimum_required(VERSION 3.16)
set(IDF_TARGET esp32s3)
# The V4's USB-C port is the ESP32-S3's own USB Serial/JTAG, with no serial bridge, and its SX1262
# feeds a front-end amplifier. Heltec measured +28.7 dBm out at a setting of +18 and 0.3 dB more at
# +22, so High stops at +18 (D67).
add_compile_definitions(REAPER_HELTEC_V4=1 REAPER_USB_SERIAL_JTAG=1 REAPER_SX1262_MAX_DBM=18)
# This board can also use Meshtastic's and MeshCore's public channels (D75).
add_compile_definitions(REAPER_OTHER_NETWORKS=1)
# Bench builds only: the radio status reason carries how well the radio shares its time.
if(REAPER_SHARE_COUNTS)
  add_compile_definitions(REAPER_SHARE_COUNTS=1)
endif()
# tools/build-firmware.sh sets this for the desk relay test build only.
if(REAPER_TEST_RELAYED_ONLY)
  add_compile_definitions(REAPER_TEST_RELAYED_ONLY=1)
endif()
set(EXTRA_COMPONENT_DIRS "${CMAKE_CURRENT_LIST_DIR}/../components/reaper_protocol" "${CMAKE_CURRENT_LIST_DIR}/../components/reaper_device" "${CMAKE_CURRENT_LIST_DIR}/../components/reaper_crypto" "${CMAKE_CURRENT_LIST_DIR}/../components/reaper_mesh" "${CMAKE_CURRENT_LIST_DIR}/../components/reaper_radio")
set(COMPONENTS main)
include($ENV{IDF_PATH}/tools/cmake/project.cmake)
project(reaper_mesh_usb VERSION 0.0.1)
