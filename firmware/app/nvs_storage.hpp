#pragma once
#include "reaper/configuration.hpp"
#include "nvs.h"

class NvsStorage final : public reaper::device::Storage {
 public:
  NvsStorage();
  ~NvsStorage() override;
  reaper::device::ReadStatus read(std::uint8_t*, std::size_t, std::size_t&) noexcept override;
  reaper::device::CommitStatus commit(const std::uint8_t*, std::size_t) noexcept override;
  // Saves and returns the next boot counter. Zero means it could not be saved, and the radio must
  // not transmit: a repeated counter could look like a replay of this radio's earlier frames.
  // A board with no saved counter begins at `first`, so erasing storage does not repeat old message
  // IDs, which a recipient could discard as duplicates. Pass a random value.
  std::uint32_t next_boot_counter(std::uint32_t first) noexcept;
  // This board's node ID (D78): the saved one, or a random one the first time. A board set up
  // before IDs were random keeps the ID made from its chip until its owner asks for a new one,
  // because people's keys and conversations are saved under it. Without storage it is `random`,
  // unsaved.
  std::uint64_t node_id(std::uint64_t chip, std::uint64_t random) noexcept;
  bool save_node_id(std::uint64_t node) noexcept;
  // Whether a paired phone may update the firmware without a press of the button (D91).
  bool wireless_updates() noexcept;
  bool save_wireless_updates(bool on) noexcept;
  // Wipes everything from flash, not only its entries. The board must restart right after.
  bool erase() noexcept;

 private:
  nvs_handle_t handle_ = 0;
  bool ready_ = false;
};
