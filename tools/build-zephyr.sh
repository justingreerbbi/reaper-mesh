#!/usr/bin/env bash
# Builds an nRF52840 board's firmware with the Zephyr workspace and SDK pinned in
# firmware/zephyr.lock.json (run tools/bootstrap-zephyr.sh first): the Seeed SenseCAP T1000-E (D57)
# or the RAKwireless WisBlock RAK4631 (D62). Writes build/BOARD/ with the application image and
# manifest the browser installer publishes, and UF2 files for installing by hand (see
# tools/nrf-package.py).
#
# usage: bash tools/build-zephyr.sh t1000-e|rak4631
set -euo pipefail
board="${1:-}"
case "$board" in
  t1000-e) prefix=t1000e ;;
  rak4631) prefix=rak4631 ;;
  *)
    echo 'usage: bash tools/build-zephyr.sh t1000-e|rak4631' >&2
    exit 2
    ;;
esac
# Zephyr reads an exported BOARD as its own board name, over the one each CMakeLists.txt sets. CI
# exports one with our board ID.
unset BOARD
repo_root="$(cd "$(dirname "$0")/.." && pwd)"
tools="$repo_root/.tools"
lock="$repo_root/firmware/zephyr.lock.json"
expected_commit="$(python3 -c "import json;print(json.load(open('$lock'))['commit'])")"
sdk_version="$(python3 -c "import json;print(json.load(open('$lock'))['sdk']['version'])")"
export ZEPHYR_BASE="$tools/zephyr/zephyr"
export ZEPHYR_SDK_INSTALL_DIR="$tools/zephyr-sdk-$sdk_version"
export PATH="$tools/zephyr-venv/bin:$PATH"
if [ ! -d "$ZEPHYR_BASE" ] || [ ! -d "$ZEPHYR_SDK_INSTALL_DIR" ]; then
  echo 'Run bash tools/bootstrap-zephyr.sh first.' >&2
  exit 1
fi
if [ "$(git -C "$ZEPHYR_BASE" rev-parse HEAD)" != "$expected_commit" ]; then
  echo "Unexpected Zephyr revision; firmware/zephyr.lock.json requires $expected_commit." >&2
  exit 1
fi
# REAPER_RELAY_TEST=1 builds the desk relay test firmware into its own folder.
build_dir="$repo_root/build/$board"
extra=()
suffix=""
if [ "${REAPER_RELAY_TEST:-}" = 1 ]; then
  build_dir="$repo_root/build/$board-relay-test"
  extra=(-D REAPER_TEST_RELAYED_ONLY=1)
  suffix="-relay-test"
fi
cmake -S "$repo_root/firmware/$board" -B "$build_dir" -G Ninja ${extra[@]+"${extra[@]}"}
ninja -C "$build_dir"
version="$(sed -n "s/.*\"$prefix-reaper-mesh-v\([0-9.]*\)\".*/\1/p" \
  "$repo_root/firmware/components/reaper_device/include/reaper/version.hpp")"
if [ -z "$version" ]; then
  echo "No $prefix firmware version in version.hpp." >&2
  exit 1
fi
python3 "$repo_root/tools/nrf-package.py" "$build_dir" "$prefix-reaper-mesh-v$version$suffix" "$board"
