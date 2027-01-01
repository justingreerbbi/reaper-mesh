# Flashing firmware

There are three ways to put Reaper Mesh firmware on a board:

| | Best for | What you need |
| --- | --- | --- |
| **[Browser installer](#install-from-your-browser)** | Everyone. Pick your board and click Install | Chrome, Edge or Brave on a computer, and a USB cable |
| **[Without a cable](#update-without-a-cable)** | Updating a radio that already has `v0.19.0` or newer | The web app in Chrome or Edge, or the phone app |
| **[Build from source](#build-and-install-from-source)** | Developers changing the firmware | The ESP-IDF toolchain, about 20 minutes to set up |

The first and last write the same four images, check the board first, and keep your Reaper Mesh settings,
Bluetooth pairings and network keys. The **Seeed SenseCAP T1000-E** and the **RAKwireless WisBlock
RAK4631** use their own bootloaders instead: see [T1000-E](#seeed-sensecap-t1000-e) and
[RAK4631](#rakwireless-wisblock-rak4631).

> [!IMPORTANT]
> Releases are not signed yet. The browser installer serves firmware built by this repository's
> CI from the latest `main`, and checks every image against its published SHA-256 hash; that
> detects corruption, not a malicious publisher. Installing replaces the board's existing
> firmware. Boards with secure boot or flash encryption are refused.

## Install from your browser

1. Open the installer: **<https://reapermesh.com/flash/>**, or
   **Device → Update firmware → Open the installer** in the web portal.
2. **Choose your radio** from the [board list](../boards/README.md). Each shows the firmware
   version it will install.
3. Plug the board in with a USB **data** cable and close the web portal or anything else using
   it.
4. Select **Connect and install**, pick the board's port in the browser's list, and keep it
   plugged in for about a minute. The page asks before you leave it while it is writing.

Before writing, the installer downloads the four images and checks their sizes and SHA-256
hashes, then confirms the board has the right processor and flash size and that secure boot and
flash encryption are off, the same checks as the command-line updater below. After writing, the
board's bootloader confirms every image with an MD5 check, and the board restarts. Open the
portal and connect to confirm the new version. The **Technical log** on the page shows every
step.

**Download firmware instead**, under the Install button, saves the chosen board's firmware as a
zip, in any browser. It holds the same four images, checked against their published hashes, a
`README.txt` with the `esptool.py write_flash` command and offsets, `SHA256SUMS`, and the license
notices. Write only those four images: never erase the whole chip, which deletes the settings,
pairings and keys. For the nRF52840 boards the zip instead holds the application image and a
`README.txt` that says how to install it.

The installer's code is in `agents/flasher/`. To try a local copy with firmware you built, run
`npm run build:site` and then `npm run preview:site`, and open
<http://127.0.0.1:4173/flash/>. How the hosted copy is built and published is in
[Development and CI](../contributing/development.md#github-pages).

## Update without a cable

Once a radio has `v0.19.0`, you can update it over Bluetooth from the web app or the phone app. Each radio needs the cable
one more time to get that version.

1. Connect to the radio and stay close to it. The phone or computer needs internet.
2. Open **Device → Update firmware** and choose **Check for new firmware**.
3. Hold the radio's main button for **5 seconds**. This shows someone is at the radio, and allows an update for 2 minutes.
4. Choose **Install** and keep the app open. We expect it to take a few minutes. The radio works normally meanwhile.
5. The radio restarts, the app connects again, and the page says which version it runs.

Your settings, keys and pairings stay. If the connection drops, the update carries on when the radio is back. If you
stop it, or the radio restarts, it keeps the firmware it had.

| | If the new firmware doesn't start | If the power goes out |
| --- | --- | --- |
| Heltec boards, T-Beam | The radio goes back to the old firmware by itself | It keeps the old firmware, or goes back to it |
| T1000-E, RAK4631 | It needs a cable | Harmless until the last step, which takes about 10 seconds. During that step it needs a cable |

**Which apps can do it over Bluetooth:** the phone app, and the web app in Chrome and Edge on a computer or Android. Safari,
Firefox and every browser on an iPhone have no Bluetooth for web pages. The desktop app connects over USB only, and
the same page works there.

**A radio you can't reach.** Turn on **Allow without the button** on the same page before you put it up. Any phone paired with
the radio can then update it. Turning it on needs the button or USB. The RAK4631 has no button, so connect it over USB
once to turn this on.

**Your own build.** In the web app, **Use a file** takes the application image, such as
`build/heltec-v4/reaper_mesh_usb.bin`.

> [!NOTE]
> So far this has run on one real radio, a Heltec V4, over USB and over Bluetooth from the iPhone app. The other boards have
> only been tested on a computer. Keep a cable at hand the first time, above all for the T1000-E and the RAK4631. What was
> tested is in [Status](../overview/status.md#what-works).

## Build and install from source

This builds the firmware yourself and installs it with the command-line updater.

### What you need

- A supported board and a USB data cable ([Hardware](hardware.md)).
- macOS or Linux with Git, Python 3.9+ and Node.js 24 or 25.
- About 3 GB of free disk space for the ESP-IDF toolchain.

### 1. Install the toolchain (once)

From the repository root:

```sh
bash tools/bootstrap-esp-idf.sh
```

This downloads ESP-IDF 5.5.4, pinned to an exact commit in `firmware/esp-idf.lock.json`, into
the ignored `.tools/` folder. It does not touch anything outside the repository.

### 2. Build

| Board | Build command | Manifest |
| --- | --- | --- |
| Heltec V3 | `bash tools/build-firmware.sh` | `build/heltec-v3/reaper-manifest.json` |
| Wireless Stick V3 | `bash tools/build-firmware.sh heltec-stick-v3` | `build/heltec-stick-v3/reaper-manifest.json` |
| Heltec V4 | `bash tools/build-firmware.sh heltec-v4` | `build/heltec-v4/reaper-manifest.json` |
| T-Beam V1.2 | `bash tools/build-firmware.sh tbeam-v12` | `build/tbeam-v12/reaper-manifest.json` |

The build writes a manifest that records each image's size, hash and flash address, the source
commit, the SDK version and the protocol versions.

### 3. Check the build

Validate the build without opening any device:

```sh
python3 tools/update-firmware.py
```

For another board, add its manifest, for example `--manifest build/tbeam-v12/reaper-manifest.json`.

### 4. Install

Close the web portal (or disconnect it) so the USB port is free, keep the board on USB power,
then run the same command with `--flash` and the board's port:

```sh
python3 tools/update-firmware.py --flash --port /dev/cu.usbserial-0001
```

Find the port with `ls /dev/cu.*` on macOS or `ls /dev/ttyUSB* /dev/ttyACM*` on Linux. The
Heltec's CP2102 usually shows as `usbserial-…`; the T-Beam's CH9102 as `wchusbserial…`. The
Heltec V4 has no bridge: its native USB shows as `usbmodem…`, the same name nRF52840 boards get,
so check which board is plugged in. The updater refuses a port whose chip or flash size does not
match the manifest.

The updater shows progress and verifies every image after writing it.

### 5. Confirm it worked

Open the web portal, connect over USB, and check on the **Device** tab that:

- the firmware version is the one you built,
- your settings (name, region, radio) are still there, and
- the radio status reads **ready** (or tells you what it is waiting for, such as a network).

A freshly flashed board is silent until it has a region, its radio is in Mesh and you have
chosen a radio network. The **Device** tab lists those steps under **Finish setting up**; see
[Setting up a new board](web-portal.md#setting-up-a-new-board).

## Heltec WiFi LoRa 32 V4

The V4 (D64) installs like the other ESP32 boards, from the browser installer or
the updater, with `--manifest build/heltec-v4/reaper-manifest.json`. The installer serves it once
CI has built it from `main`.

- Its USB-C port is the ESP32-S3's own USB, so the installer and updater restart it into the ROM
  loader themselves. If that fails, hold **PRG**, tap **RST**, release PRG and run the install
  again: the port can come back under a new name.
- Installing over Heltec's factory firmware replaces it, and neither tool saves it first. To keep
  a copy, read the flash with esptool's `read_flash` before installing.
- Attach a 915 MHz antenna before turning the radio on. The front-end amplifier must never transmit
  without one.

## Seeed SenseCAP T1000-E

Use the [browser installer](#install-from-your-browser) like the other boards: choose
**Seeed SenseCAP T1000-E**, click **Connect and install** and pick the T1000-E's port. Nothing needs
to be put in a special mode first (D57).

- The installer opens the port at 1200 baud and closes it, which restarts the T1000-E into its
  bootloader, whether it runs Reaper Mesh or other firmware such as Meshtastic. The bootloader
  appears as a new USB device named `T1000_E`. The first time, the page asks you to choose that port
  once; after that it is found automatically.
- **Over Reaper Mesh** it sends the application only, about 20 seconds, and keeps settings,
  Bluetooth pairings and network keys.
- **Over other firmware** it also blanks Reaper's settings, key and Bluetooth areas, because Reaper
  never erases storage it cannot read. This takes about a minute and a half, most of it erasing.
- If the T1000-E is already in its bootloader, the page cannot tell what it ran and asks whether to
  keep or blank that data.

The bootloader and SoftDevice are never written, so an interrupted install can always be run again.
If the T1000-E stops showing a port, hold its button while plugging it in to start the bootloader.

To build it yourself, install the pinned Zephyr toolchain once (about 2.6 GB under `.tools/`), then
build:

```bash
bash tools/bootstrap-zephyr.sh
```

```bash
bash tools/build-zephyr.sh t1000-e
```

`build/t1000-e/` then holds the application image the installer publishes and two UF2 files for its
bootloader drive: `-install.uf2` (also blanks the data areas, for a first install) and `-update.uf2`
(keeps them). `tools/hardware-nrf-install.ts t1000-e` installs a build over USB from this computer
with the installer's own code. To go back to Meshtastic, open the bootloader drive by holding the
button while plugging in, and copy Meshtastic's T1000-E UF2 onto it.

## RAKwireless WisBlock RAK4631

The RAK4631 installs the same way as the T1000-E (D62): choose **RAKwireless WisBlock RAK4631**,
click **Connect and install** and pick its port. Over Meshtastic or another Arduino-based firmware
the port shows Adafruit's USB ID, and over Reaper Mesh it is named `Reaper Mesh RAK4631`.

- The 1200-baud restart opens the bootloader as a new USB device named `WisBlock RAK4631`; the first
  time, the page asks you to choose that port once.
- **Over Reaper Mesh** it sends the application only, about 20 seconds, and keeps settings,
  Bluetooth pairings and network keys. **Over other firmware** it also blanks Reaper's data areas,
  about a minute and a quarter.
- The bootloader and SoftDevice (S140 v6.1.1) are never written. If the RAK4631 stops showing a
  port, press the base board's reset button twice quickly to start the bootloader, which also opens
  its drive.
- Once, after a first install sent while the bootloader's drive was open, the new firmware's USB port
  did not appear until the reset button was pressed once. Updates started by the installer's
  1200-baud restart came up on their own.

To build it, install the Zephyr toolchain as above, then:

```bash
bash tools/build-zephyr.sh rak4631
```

`build/rak4631/` holds the same kinds of files as the T1000-E's, and
`tools/hardware-nrf-install.ts rak4631` installs a build from this computer. To go back to
Meshtastic, open the bootloader drive (reset twice quickly) and copy Meshtastic's RAK4631 UF2 onto it.

## If something goes wrong

| Problem | Fix |
| --- | --- |
| The installer or updater cannot reach the bootloader | Hold **PRG/BOOT**, tap **RESET**, release PRG, then run the same command again |
| The install stopped partway | Assume the app is incomplete. Run the same install again; this has recovered every interrupted install so far |
| The port will not open, or is busy | Close anything else using it (the portal, another tab, a serial monitor), unplug and replug the cable at the computer, and retry |
| The board connects but storage reports an error | Do **not** erase the board. Read the error in **Device → Diagnostics** and open an issue |

The board's ROM loader is always available, so a failed install can be reinstalled. There is
no automatic rollback yet.

## What the updater checks

The command-line updater (`tools/update-firmware.py`) refuses to write unless everything matches. The Pages build runs
the same validation on every firmware image before publishing it, and the browser installer repeats the hash, chip,
flash-size and security checks on the board itself:

- **Source:** the build is from a clean, committed tree, with supported protocol and storage
  schemas and the pinned SDK.
- **Target:** the board's chip and flash size match the manifest (ESP32-S3 with 8 MB for the
  Heltec V3 boards, ESP32-S3 with 16 MB for the Heltec V4, ESP32 with 4 MB for the T-Beam). Wrong
  targets fail closed.
- **Images:** every path, flash offset, size and SHA-256 hash, the ESP image checksums, and the
  fixed partition table.
- **Security:** secure boot and flash encryption are off, read without changing any eFuse.

It writes four images (bootloader, partition table, OTA data and the application) and never the
settings (`reaper_nvs`), Bluetooth (`nvs`) or key (`reaper_keys`) partitions. It never erases
the whole chip. Checksums detect corruption; they do not prove who built the firmware.

### Options

| Option | Use |
| --- | --- |
| `--manifest PATH` | Choose a board's manifest (required for every board except the Heltec V3) |
| `--flash --port PORT` | Install to that port |
| `--allow-dirty` | Allow a build from uncommitted changes, for local development only. It prints a warning and is never a release build |
| `--python PATH` | Use another Python environment that has esptool 4.12.0 |

## Build a firmware bundle

To hand someone a ready-to-flash package:

```sh
python3 tools/package-firmware.py --output build/heltec-v3/heltec-reaper-mesh-v0.11.1.zip
```

The zip holds the images, manifest, a standalone updater, an exact source archive,
`SHA256SUMS`, recovery instructions and the required SDK and Semtech notices. It refuses to
overwrite an existing file and uploads nothing. For the T-Beam, pass its `--manifest`.

## Hardware test tools

`tools/hardware-*.ts` and `tools/hardware-smoke.py` run checks against real boards, for example
two-board delivery:

```sh
node tools/hardware-pair-smoke.ts .tools/espressif/python_env/idf5.5_py3.12_env/bin/python \
  /dev/cu.usbserial-0001 /dev/cu.wchusbserial57700003341
```

They are never run by `npm run check`. Some change board settings and restore them afterward,
so read a tool's header before running it, and close the portal first.
