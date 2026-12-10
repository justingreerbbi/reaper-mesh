# Flashing goes through the Adafruit nRF52 UF2 bootloader the RAK4631 ships with (the browser
# installer's serial DFU, or a UF2 file on its drive). Zephyr's own rak4631 board assumes a debug
# probe and MCUboot, so this board keeps that bootloader and its SoftDevice instead.
board_runner_args(uf2 "--board-id=WisBlock-RAK4631-Board")
include(${ZEPHYR_BASE}/boards/common/uf2.board.cmake)
