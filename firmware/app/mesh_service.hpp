#pragma once
#if defined(REAPER_T1000_E)
#include "t1000e_radio_bus.hpp"
#include "t1000e_profile.hpp"
#include "reaper/lr1110.hpp"
#elif defined(REAPER_RAK4631)
#include "rak4631_radio_bus.hpp"
#include "rak4631_profile.hpp"
#else
#include "radio_bus.hpp"
#endif
#ifdef REAPER_TBEAM_V12
#include "reaper/sx1276.hpp"
#endif
#ifdef REAPER_OTHER_NETWORKS
#include "shared_radio.hpp"
#endif
#include "reaper/session.hpp"
#include "reaper/network.hpp"
#include "reaper/mesh.hpp"
class MeshService {
 public:
#if defined(REAPER_TBEAM_V12)
  using Driver = reaper::radio::Sx1276;
#elif defined(REAPER_T1000_E)
  using Driver = reaper::radio::Lr1110;
#elif defined(REAPER_OTHER_NETWORKS)
  using Driver = SharedRadio;
#else
  using Driver = reaper::radio::Radio;
#endif
  MeshService(reaper::device::MessageQueue&, reaper::device::Inbox&, reaper::device::RadioInfo&,
              reaper::device::Network&, reaper::device::Text<64> device, std::uint32_t boot,
              const reaper::crypto::Key& nonce_seed, std::uint64_t node,
              bool antenna_verified = false);
  reaper::device::Discovery& discovery() { return discovery_; }
  reaper::device::LinkTest& link_test() { return link_test_; }
  reaper::mesh::AddressBook& addresses() { return mesh_.link().addresses(); }
  Driver& radio() { return radio_; }
  void begin();
  // `attached` means an agent is connected. Without one, the radio relays and sends nothing of its
  // own (D50).
  void tick(const reaper::device::Snapshot*, std::uint64_t now, bool attached = true);
  // A repeater whose radio chip has not come back for this long asks the board to restart. Nobody
  // is there to do it.
  static constexpr std::uint64_t kRetryMs = 30000, kRestartMs = 600000;
  bool restart_due(std::uint64_t now, bool attached) const {
    return info_.repeater && !attached && now >= working_at_ + kRestartMs;
  }
  // Since the board started: how often the radio chip stopped answering, the command it stopped at
  // the last time, and how often it was found without its settings. For the Debug page.
  struct RadioFaults {
    std::uint32_t stopped = 0, lost = 0;
    std::uint8_t command = 0;
  };
  RadioFaults radio_faults() const { return {stopped_, radio_.lost(), stopped_at_}; }

 private:
  reaper::device::MessageQueue& messages_;
  reaper::device::Inbox& inbox_;
  reaper::device::RadioInfo& info_;
  reaper::device::Network& network_;
  std::uint32_t applied_network_ = 0;
  reaper::device::Text<64> device_{};
  std::uint32_t boot_ = 0;  // Zero means the boot counter could not be saved: nothing transmits.
  reaper::crypto::Key nonce_seed_{};
  std::uint64_t node_;
  const bool antenna_verified_;
  RadioBus bus_{};
  Driver radio_;
  reaper::mesh::Mesh mesh_;
  reaper::device::Discovery discovery_;
  reaper::device::LinkTest link_test_;
  // Who the frame being sent belongs to.
  enum class Sender : std::uint8_t { Mesh, Discovery, LinkTest, Other } sender_ = Sender::Mesh;
  void sent(bool success, std::uint64_t now);
#ifdef REAPER_OTHER_NETWORKS
  // Public on Meshtastic and MeshCore (D75), only while the switch is on.
  reaper::mesh::OtherNetworks other_;
  bool sharing_ = false;
  void hear_others(std::uint64_t now, bool attached);
  void send_public(const reaper::device::MessageRecord&, std::uint64_t now);
#endif
  reaper::device::Settings settings_{};
  bool configured_ = false, pending_ = false, tx_ = false;
  reaper::mesh::Frame frame_{};
  std::uint64_t pending_at_ = 0;
  std::uint64_t retry_at_ = 0, working_at_ = 0;
  bool silent_ = false;
  std::uint32_t stopped_ = 0;
  std::uint8_t stopped_at_ = 0;
};
