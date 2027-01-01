# Zephyr application for the RAKwireless WisBlock RAK4631 core (nRF52840, SX1262), decision D62. Like
# the Wireless Stick V3 with the Heltec V3 (D55), it reuses the T1000-E's Zephyr adapters (USB,
# storage, key area, Bluetooth and the main loop) and configuration unchanged. Only the board, the
# SX1262 bus, the LED and the radio gate are its own, in src/.
cmake_minimum_required(VERSION 3.20.0)
list(APPEND BOARD_ROOT ${CMAKE_CURRENT_LIST_DIR})
set(BOARD reaper_rak4631)
set(t1000e ${CMAKE_CURRENT_LIST_DIR}/../t1000-e)
set(CONF_FILE ${t1000e}/prj.conf ${CMAKE_CURRENT_LIST_DIR}/prj.conf)
find_package(Zephyr REQUIRED HINTS $ENV{ZEPHYR_BASE})
project(reaper_rak4631 LANGUAGES C CXX)

set(fw ${CMAKE_CURRENT_LIST_DIR}/..)
set(components ${fw}/components)
target_compile_definitions(app PRIVATE REAPER_RAK4631=1)
# tools/build-rak4631.sh sets this for the desk relay test build only.
if(REAPER_TEST_RELAYED_ONLY)
  target_compile_definitions(app PRIVATE REAPER_TEST_RELAYED_ONLY=1)
endif()
target_sources(app PRIVATE
  src/rak4631_radio_bus.cpp src/board_io.cpp
  ${t1000e}/src/main.cpp ${t1000e}/src/flash_storage.cpp ${t1000e}/src/key_area.cpp
  ${t1000e}/src/flash_update.cpp ${t1000e}/src/flash_swap.c
  ${t1000e}/src/usb_serial.cpp ${t1000e}/src/ble_link.cpp ${t1000e}/src/ble_gatt.c
  ${fw}/app/mesh_service.cpp ${fw}/app/device_ui.cpp
  ${components}/reaper_protocol/protocol.cpp
  ${components}/reaper_device/discovery.cpp ${components}/reaper_device/link_test.cpp ${components}/reaper_device/configuration.cpp
  ${components}/reaper_device/session.cpp ${components}/reaper_device/messages.cpp
  ${components}/reaper_device/inbox.cpp ${components}/reaper_device/host_links.cpp
  ${components}/reaper_device/network.cpp ${components}/reaper_device/update.cpp
  ${components}/reaper_mesh/radio_packet.cpp ${components}/reaper_mesh/frame.cpp
  ${components}/reaper_mesh/address_book.cpp
  ${components}/reaper_mesh/mesh.cpp ${components}/reaper_mesh/regional.cpp
  ${components}/reaper_radio/radio.cpp ${components}/reaper_radio/hal.cpp
  ${components}/reaper_radio/vendor/sx126x.c
  ${components}/reaper_crypto/crypto_psa.cpp)
target_include_directories(app PRIVATE
  src ${t1000e}/src ${fw}/app
  ${components}/reaper_protocol/include ${components}/reaper_device/include
  ${components}/reaper_mesh/include ${components}/reaper_radio/include
  ${components}/reaper_radio/vendor ${components}/reaper_crypto/include)
