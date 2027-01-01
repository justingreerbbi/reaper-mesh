#pragma once
namespace reaper::device {
// Firmware images are named {device}-reaper-mesh-v{semver} (decision D8). 0.x is pre-release.
// The desk relay test build says so in its name, so it can't be mistaken for normal firmware.
#ifdef REAPER_TEST_RELAYED_ONLY
#define REAPER_FIRMWARE_SUFFIX "-relay-test"
#else
#define REAPER_FIRMWARE_SUFFIX ""
#endif
#if defined(REAPER_TBEAM_V12)
#define REAPER_BOARD_ID "tbeam-v12"
inline constexpr char kFirmwareVersion[] = "tbeam-reaper-mesh-v0.19.0" REAPER_FIRMWARE_SUFFIX;
#elif defined(REAPER_T1000_E)
#define REAPER_BOARD_ID "t1000-e"
inline constexpr char kFirmwareVersion[] = "t1000e-reaper-mesh-v0.19.0" REAPER_FIRMWARE_SUFFIX;
#elif defined(REAPER_RAK4631)
#define REAPER_BOARD_ID "rak4631"
inline constexpr char kFirmwareVersion[] = "rak4631-reaper-mesh-v0.19.0" REAPER_FIRMWARE_SUFFIX;
#elif defined(REAPER_HELTEC_V4)
#define REAPER_BOARD_ID "heltec-v4"
inline constexpr char kFirmwareVersion[] = "heltec-v4-reaper-mesh-v0.19.0" REAPER_FIRMWARE_SUFFIX;
#elif defined(REAPER_HELTEC_STICK_V3)
#define REAPER_BOARD_ID "heltec-stick-v3"
inline constexpr char kFirmwareVersion[] =
    "heltec-stick-reaper-mesh-v0.19.0" REAPER_FIRMWARE_SUFFIX;
#else
#define REAPER_BOARD_ID "heltec-v3"
inline constexpr char kFirmwareVersion[] = "heltec-reaper-mesh-v0.19.0" REAPER_FIRMWARE_SUFFIX;
#endif
// The board an image is for, as in agents/boards.json. Updates check it (see update.hpp).
inline constexpr char kBoardId[] = REAPER_BOARD_ID;
// Short form shown in the corner of the device screen.
inline constexpr char kDisplayVersion[] = "v0.19.0";
}  // namespace reaper::device
