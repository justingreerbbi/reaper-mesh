#pragma once
#include "reaper/configuration.hpp"
#include "reaper/messages.hpp"
#include "reaper/inbox.hpp"
#include "reaper/discovery.hpp"
#include "reaper/link_test.hpp"
#include "reaper/address_book.hpp"
#include "reaper/update.hpp"

namespace reaper::device {
// Bluetooth pairing as seen over the host protocol (D47).
struct PairingView {
  const char* state = "closed";  // closed, open, passkey, full, paired, failed, forgotten or
                                 // unavailable
  int passkey = -1;              // negative when none is showing
  std::uint32_t seconds = 0, bonds = 0;
  const char* name = "";  // advertised name while open
};
class PairingControl {
 public:
  virtual void open(std::uint64_t now) = 0;
  virtual PairingView view(std::uint64_t now) const = 0;

 protected:
  ~PairingControl() = default;
};
// Which network the radio belongs to, as seen over the host protocol (D50).
enum class NetworkMode : std::uint8_t { Unset = 0, Open = 1, Team = 2 };
struct NetworkView {
  // Epoch is what this radio sends with if it holds the team key, and its floor otherwise.
  std::uint32_t mode = 0, generation = 0, epoch = 0, proven_epoch = 0;
  bool team_loaded = false, healthy = false;
  char relay_fingerprint[17]{}, team_fingerprint[17]{}, proof[65]{};
};
class NetworkControl {
 public:
  virtual NetworkView view() const = 0;
  // Each returns the reply state: "ok" or the reason for refusing.
  virtual const char* fill(std::uint32_t mode, std::uint32_t generation, std::uint32_t epoch,
                           const std::array<std::uint8_t, 32>* relay_chain,
                           const std::array<std::uint8_t, 32>* device_key,
                           const std::array<std::uint8_t, 32>* proof,
                           const std::array<std::uint8_t, 32>* cover) = 0;
  virtual const char* load_team(std::uint32_t generation, std::uint32_t epoch,
                                const std::array<std::uint8_t, 32>& team_chain) = 0;
  // An agent has started this epoch, and this proves it. Also announces it over the radio.
  virtual const char* advance(std::uint32_t epoch, const std::array<std::uint8_t, 32>& proof) = 0;
  virtual const char* erase() = 0;

 protected:
  ~NetworkControl() = default;
};
// What an agent asked to have reset. The board does it a moment later, once the reply has left, and
// then restarts.
struct ResetRequest {
  enum class Action : std::uint8_t { None = 0, NewId = 1, Erase = 2 } action = Action::None;
  std::uint64_t at = 0;
  static constexpr std::uint64_t kDelayMs = 750;
  bool due(std::uint64_t now) const { return action != Action::None && now - at >= kDelayMs; }
};
// One physical USB/UART peer. Retains authority across logical reconnects.
class Session {
 public:
  Session(Configuration& authority, Text<64> device, Text<64> boot,
          MessageQueue* messages = nullptr, RadioInfo* radio = nullptr, Inbox* inbox = nullptr,
          Discovery* discovery = nullptr, PairingControl* pairing = nullptr,
          NetworkControl* network = nullptr, LinkTest* link_test = nullptr,
          mesh::AddressBook* addresses = nullptr, ResetRequest* resets = nullptr,
          Updater* updater = nullptr);
  void tick(std::uint64_t now) {
    now_ = now;
    if (messages_)
      messages_->tick(now);
  }
  bool handle(const protocol::Message& request, protocol::Message& reply);
  // Raw bytes from the link that owns the session: a block of a firmware image (D91).
  bool handle_bulk(const std::uint8_t* data, std::size_t size, protocol::Message& reply);
  bool take_error(protocol::Message& reply);
  // An unsolicited alert that a new message is in the inbox, for an agent that asked for alerts.
  // Mark it sent only once it was written. It is a hint: agents still read by query.
  bool take_alert(protocol::Message& alert);
  void alert_sent();
  void reset();
  // Whether the next request arrived over a link that proves physical access: USB, not Bluetooth.
  // Only such a link may open pairing, see a passkey or change keys without a button press.
  void set_physical(bool physical) { physical_ = physical; }
  bool synchronized() const { return active_ && compatible_ && synchronized_; }

 private:
  Configuration& authority_;
  MessageQueue* messages_ = nullptr;
  RadioInfo* radio_ = nullptr;
  Inbox* inbox_ = nullptr;
  Discovery* discovery_ = nullptr;
  PairingControl* pairing_ = nullptr;
  NetworkControl* network_ = nullptr;
  LinkTest* link_test_ = nullptr;
  mesh::AddressBook* addresses_ = nullptr;
  ResetRequest* resets_ = nullptr;
  Updater* updater_ = nullptr;
  std::uint32_t agent_features_ = 0, alerted_ = 0;
  bool physical_ = false;
  struct NodeView {
    mesh::MessageKey key{};
    Text<64> name{};
    mesh::PositionReport position{};
    std::uint64_t seen = 0;
    bool repeater = false;
  };
  std::array<NodeView, 32> node_snapshot_{};
  std::uint32_t node_generation_ = 0;
  std::size_t node_count_ = 0;
  std::uint64_t now_ = 0;
  Text<64> device_, boot_, link_{}, owner_{};
  bool active_ = false, compatible_ = false, admitted_ = false, synchronized_ = false,
       fault_ = false;
  void error(protocol::Message& reply) const;
  void update_status(protocol::Message& reply, std::uint32_t request, const char* reason) const;
};
}  // namespace reaper::device
