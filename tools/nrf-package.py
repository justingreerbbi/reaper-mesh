#!/usr/bin/env python3
"""Packages an nRF52840 board's build for its Adafruit nRF52 bootloader (D57, D62).

Usage: python3 tools/nrf-package.py BUILD_DIR FIRMWARE_ID BOARD

BOARD is t1000-e or rak4631. Reads BUILD_DIR/zephyr/zephyr.bin and writes, in BUILD_DIR:
  FIRMWARE_ID.bin           the application, right after the board's SoftDevice. The browser
                            installer sends it over the bootloader's serial DFU, alone for an
                            update or padded with 0xff up to 0xea000 for a first install.
  FIRMWARE_ID-update.uf2    the application only; settings, keys and Bluetooth pairings are kept.
  FIRMWARE_ID-install.uf2   also blanks the data areas, for a first install over other firmware.
  reaper-manifest.json      what tools/build-site.ts publishes to the installer.

The layout must match each board's devicetree (firmware/BOARD/boards/) and NRF_BOARDS in
agents/flasher/nrf-dfu.ts.
"""

import hashlib
import json
import os
import re
import subprocess
import sys
from pathlib import Path

FAMILY_NRF52840 = 0xADA52840
# Each board's name and application start, right after its SoftDevice, as its bootloader expects.
BOARDS = {
    "t1000-e": ("Seeed SenseCAP T1000-E", 0x27000),  # SoftDevice S140 v7.3.0
    "rak4631": ("RAKwireless WisBlock RAK4631", 0x26000),  # SoftDevice S140 v6.1.1
}
# Where a wireless update waits until it has been checked (kStaging in
# firmware/t1000-e/src/flash_update.cpp). The running firmware must end before it.
STAGING = 0x85000
DATA_START = 0xE2000  # reaper_nvs, reaper_keys and Bluetooth storage, up to DATA_END
DATA_END = 0xEA000  # The end of what the bootloader's serial update can write (40 KB reserved).
PAYLOAD = 256


def blocks(chunks: list[tuple[int, bytes]]) -> bytes:
    out = bytearray()
    for index, (address, data) in enumerate(chunks):
        out += (0x0A324655).to_bytes(4, "little") + (0x9E5D5157).to_bytes(4, "little")
        for value in (0x00002000, address, len(data), index, len(chunks), FAMILY_NRF52840):
            out += value.to_bytes(4, "little")  # 0x2000: familyID present
        out += data.ljust(476, b"\x00") + (0x0AB16F30).to_bytes(4, "little")
    return bytes(out)


def split(start: int, data: bytes) -> list[tuple[int, bytes]]:
    return [
        (start + offset, data[offset : offset + PAYLOAD].ljust(PAYLOAD, b"\xff"))
        for offset in range(0, len(data), PAYLOAD)
    ]


def git(*args: str) -> str:
    return subprocess.run(["git", *args], capture_output=True, text=True, check=True).stdout.strip()


def check_swap(elf: Path) -> None:
    """flash_swap erases the firmware it was called from, so it must lie in RAM and call nothing."""
    sdk = Path(os.environ["ZEPHYR_SDK_INSTALL_DIR"])
    objdump = next(sdk.glob("**/arm-zephyr-eabi-objdump"))
    text = subprocess.run(
        [objdump, "-d", "--disassemble=flash_swap", elf], capture_output=True, text=True, check=True
    ).stdout
    lines = re.findall(r"^([0-9a-f]+):\t[0-9a-f ]+\t(\S+)[ \t]*(.*)$", text, re.M)
    if not lines:
        sys.exit("flash_swap is missing from the build")
    first, last = int(lines[0][0], 16), int(lines[-1][0], 16)
    for address, operation, operand in lines:
        target = re.match(r"(?:r\d+, )?([0-9a-f]+) <", operand)
        leaves = target and not first <= int(target[1], 16) <= last
        if (
            int(address, 16) < 0x20000000
            or operation.split(".")[0] in ("bl", "blx", "svc")
            or (leaves and operation.startswith(("b", "cb")))
        ):
            sys.exit(f"flash_swap must run from RAM alone: {address} {operation} {operand}")


def main() -> None:
    if len(sys.argv) != 4 or sys.argv[3] not in BOARDS:
        sys.exit(__doc__)
    build, firmware = Path(sys.argv[1]), sys.argv[2]
    name, app_start = BOARDS[sys.argv[3]]
    app = (build / "zephyr" / "zephyr.bin").read_bytes()
    if not app or app_start + len(app) > STAGING:
        sys.exit(f"application is empty or larger than {STAGING - app_start} bytes")
    check_swap(build / "zephyr" / "zephyr.elf")
    application = split(app_start, app)
    blank = split(DATA_START, b"\xff" * (DATA_END - DATA_START))
    (build / f"{firmware}.bin").write_bytes(app)
    (build / f"{firmware}-update.uf2").write_bytes(blocks(application))
    (build / f"{firmware}-install.uf2").write_bytes(blocks(application + blank))
    manifest = {
        "board": name,
        "target": "nrf52840",
        "firmware": firmware,
        "source_commit": git("rev-parse", "HEAD"),
        "source_dirty": bool(git("status", "--porcelain", "--untracked-files=no")),
        "flash_settings": {"flash_size": "1MB"},
        "artifacts": [
            {
                "offset": f"0x{app_start:x}",
                "file": f"{firmware}.bin",
                "size": len(app),
                "sha256": hashlib.sha256(app).hexdigest(),
            }
        ],
    }
    (build / "reaper-manifest.json").write_text(json.dumps(manifest, indent=2) + "\n")
    print(
        f"{firmware}: {len(app)} bytes at 0x{app_start:x}; install also blanks 0x{DATA_START:x}-0x{DATA_END:x}"
    )


if __name__ == "__main__":
    main()
