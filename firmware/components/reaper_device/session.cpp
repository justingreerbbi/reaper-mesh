#include "reaper/session.hpp"
#include "reaper/crypto.hpp"
#include "reaper/version.hpp"
#include <cstring>
#include <cstdio>
#include <algorithm>

namespace reaper::device {
namespace p = protocol;
namespace {
template <std::size_t N>
void set(p::FieldValue& field, const Text<N>& text) {
  field.present = true;
  field.length = text.length;
  if (text.length <= N && text.length <= p::kMaxText)
    std::memcpy(field.text.data(), text.bytes.data(), text.length);
}
void literal(p::FieldValue& field, const char* value) {
  field.present = true;
  field.length = std::strlen(value);
  std::memcpy(field.text.data(), value, field.length);
}
void number(p::FieldValue& field, std::uint32_t value) {
  field.present = true;
  field.number = value;
}
template <std::size_t N>
bool same(const p::FieldValue& field, const Text<N>& text) {
  return field.present && field.length == text.length &&
         std::memcmp(field.text.data(), text.bytes.data(), text.length) == 0;
}
bool radio_changed(const Settings& a, const Settings& b) {
  return a.region != b.region || a.radio.mode != b.radio.mode || a.radio.level != b.radio.level ||
         a.radio.boost != b.radio.boost || a.radio.relay != b.radio.relay ||
         a.radio.profile != b.radio.profile || a.radio.channels.length != b.radio.channels.length ||
         a.radio.channels.bytes != b.radio.channels.bytes ||
         a.radio.channel_ids != b.radio.channel_ids || a.other_networks != b.other_networks ||
         a.repeater != b.repeater;
}
const char* outcome(Outcome value) {
  switch (value) {
    case Outcome::Committed:
      return "committed";
    case Outcome::Conflict:
      return "conflict";
    case Outcome::Rejected:
      return "rejected";
    default:
      return "unknown";
  }
}
// A key from its USB form: exactly 32 bytes as lowercase hex.
bool hex_key(const p::FieldValue& field, crypto::Key& key) {
  if (field.length != key.size() * 2)
    return false;
  const auto digit = [](std::uint8_t c) {
    return c >= '0' && c <= '9' ? c - '0' : c >= 'a' && c <= 'f' ? c - 'a' + 10 : -1;
  };
  for (std::size_t i = 0; i < key.size(); ++i) {
    const int high = digit(field.text[i * 2]), low = digit(field.text[i * 2 + 1]);
    if (high < 0 || low < 0)
      return false;
    key[i] = static_cast<std::uint8_t>(high << 4 | low);
  }
  return true;
}
// A node by the name boards give themselves: node- and 16 hex digits. Zero for anything else.
std::uint64_t node_number(const p::FieldValue& field) {
  if (!field.present || field.length != 21 || std::memcmp(field.text.data(), "node-", 5))
    return 0;
  std::uint64_t value = 0;
  for (std::size_t i = 5; i < 21; ++i) {
    const auto c = field.text[i];
    const int digit = c >= '0' && c <= '9' ? c - '0' : c >= 'a' && c <= 'f' ? c - 'a' + 10 : -1;
    if (digit < 0)
      return 0;
    value = value << 4 | static_cast<unsigned>(digit);
  }
  return value;
}
// The bits of hello's agentFeatures.
constexpr std::uint32_t kAgentWantsAlerts = 1, kAgentHandlesPayloads = 2;
}  // namespace
Session::Session(Configuration& authority, Text<64> device, Text<64> boot, MessageQueue* messages,
                 RadioInfo* radio, Inbox* inbox, Discovery* discovery, PairingControl* pairing,
                 NetworkControl* network, LinkTest* link_test, mesh::AddressBook* addresses,
                 ResetRequest* resets, Updater* updater)
    : authority_(authority),
      messages_(messages),
      radio_(radio),
      inbox_(inbox),
      discovery_(discovery),
      pairing_(pairing),
      network_(network),
      link_test_(link_test),
      addresses_(addresses),
      resets_(resets),
      updater_(updater),
      device_(device),
      boot_(boot) {}
void Session::reset() {
  active_ = compatible_ = admitted_ = synchronized_ = fault_ = false;
  link_ = {};
  owner_ = {};
}
void Session::error(p::Message& reply) const {
  reply = {};
  reply.type = p::MessageType::Error;
  set(reply.fields[p::kErrorLink], link_);
  set(reply.fields[p::kErrorBoot], boot_);
  literal(reply.fields[p::kErrorCode], "storage-unavailable");
}
bool Session::take_alert(p::Message& alert) {
  if (!(agent_features_ & kAgentWantsAlerts) || !inbox_ || !synchronized_ ||
      inbox_->latest() == alerted_)
    return false;
  alert = {};
  alert.type = p::MessageType::InboxChanged;
  set(alert.fields[p::kInboxChangedLink], link_);
  set(alert.fields[p::kInboxChangedBoot], boot_);
  number(alert.fields[p::kInboxChangedLatest], inbox_->latest());
  return true;
}
void Session::alert_sent() {
  if (inbox_)
    alerted_ = inbox_->latest();
}
bool Session::take_error(p::Message& reply) {
  if (!fault_)
    return false;
  error(reply);
  reset();
  return true;
}
void Session::update_status(p::Message& reply, std::uint32_t request, const char* reason) const {
  reply = {};
  reply.type = p::MessageType::UpdateStatus;
  set(reply.fields[p::kUpdateStatusLink], link_);
  set(reply.fields[p::kUpdateStatusBoot], boot_);
  number(reply.fields[p::kUpdateStatusRequest], request);
  const auto state = updater_->state();
  literal(reply.fields[p::kUpdateStatusState], state == Updater::State::Failed       ? "failed"
                                               : reason                              ? "refused"
                                               : state == Updater::State::Receiving  ? "receiving"
                                               : state == Updater::State::Restarting ? "restarting"
                                                                                     : "idle");
  number(reply.fields[p::kUpdateStatusReceived], updater_->received());
  number(reply.fields[p::kUpdateStatusSize], updater_->size());
  number(reply.fields[p::kUpdateStatusBlockBytes], Updater::kBlockBytes);
  literal(reply.fields[p::kUpdateStatusBoard], kBoardId);
  number(reply.fields[p::kUpdateStatusAllowed], updater_->allowed() ? 1 : 0);
  number(reply.fields[p::kUpdateStatusApproved], updater_->approved_seconds(now_));
  if (updater_->size()) {
    constexpr char digits[] = "0123456789abcdef";
    auto& hash = reply.fields[p::kUpdateStatusSha256];
    hash.present = true;
    hash.length = 64;
    for (std::size_t i = 0; i < 32; ++i) {
      hash.text[2 * i] = static_cast<std::uint8_t>(digits[updater_->sha256()[i] >> 4]);
      hash.text[2 * i + 1] = static_cast<std::uint8_t>(digits[updater_->sha256()[i] & 15]);
    }
  }
  if (reason)
    literal(reply.fields[p::kUpdateStatusReason], reason);
}
bool Session::handle_bulk(const std::uint8_t* data, std::size_t size, p::Message& reply) {
  if (!updater_ || !synchronized() || !admitted_)
    return false;
  update_status(reply, 0, updater_->block(data, size, now_));
  return true;
}
bool Session::handle(const p::Message& request, p::Message& reply) {
  // Public callers may construct messages directly; validate before indexing/copying.
  std::array<std::uint8_t, p::kMaxPayload> scratch{};
  std::size_t size = 0;
  if (!p::encode_payload(request, scratch.data(), scratch.size(), size))
    return false;
  reply = {};
  if (request.type == p::MessageType::Hello) {
    reset();
    const auto& link = request.fields[p::kHelloLink];
    link_.assign(link.text.data(), link.length);
    if (!authority_.healthy()) {
      error(reply);
      return true;
    }
    compatible_ = request.fields[p::kHelloMinVersion].number <= 1 &&
                  request.fields[p::kHelloMaxVersion].number >= 1;
    agent_features_ = request.fields[p::kHelloAgentFeatures].present
                          ? request.fields[p::kHelloAgentFeatures].number
                          : 0;
    const auto& owner = request.fields[p::kHelloOwner];
    if (owner.present && compatible_) {
      owner_.assign(owner.text.data(), owner.length);
      admitted_ = authority_.admit(owner_);
    }
    active_ = true;
    reply.type = p::MessageType::Welcome;
    set(reply.fields[p::kWelcomeLink], link_);
    set(reply.fields[p::kWelcomeDevice], device_);
    set(reply.fields[p::kWelcomeBoot], boot_);
    number(reply.fields[p::kWelcomeMinVersion], 1);
    number(reply.fields[p::kWelcomeMaxVersion], 1);
    number(reply.fields[p::kWelcomeConfigSchema], 1);
    number(reply.fields[p::kWelcomeFeatures],
           23 | (messages_ ? 8 : 0) | (radio_ ? 32 : 0) | (inbox_ ? 64 : 0) |
               (discovery_ ? 384 : 0) | 512 | 1024 | 2048 |
               (radio_ && radio_->tx_boost ? 4096 : 0) | (pairing_ ? 8192 : 0) |
               (network_ ? 16384 + 65536 : 0) | (inbox_ ? 32768 : 0) | 131072 | 262144 |
               (link_test_ ? 524288 : 0) | (radio_ && radio_->other_networks ? 1048576 : 0) |
               (addresses_ ? 2097152 : 0) | (resets_ ? 4194304 : 0) |
               (messages_ && radio_ ? 8388608 : 0) | (radio_ && link_test_ ? 16777216 : 0) |
               (updater_ ? 33554432 : 0));
    number(reply.fields[p::kWelcomeMaxPayload], p::kMaxPayload);
    number(reply.fields[p::kWelcomeReceiptCapacity], Configuration::kReceiptCapacity);
    number(reply.fields[p::kWelcomeOwnerCapacity], Configuration::kOwnerCapacity);
    number(reply.fields[p::kWelcomeOwnerAdmitted], admitted_ ? 1 : 0);
    number(reply.fields[p::kWelcomeRegions], 3);
    number(reply.fields[p::kWelcomeMaxLabelBytes], 64);
    literal(reply.fields[p::kWelcomeFirmware], kFirmwareVersion);
    number(reply.fields[p::kWelcomeRadioVersion], radio_ ? 3 : 0);
    number(reply.fields[p::kWelcomeRadioSchema], 1);
    number(reply.fields[p::kWelcomeMaxChannels], 8);
    number(reply.fields[p::kWelcomeScreenVersion], 1);
    number(reply.fields[p::kWelcomeChannelIdVersion], 1);
    if (inbox_) {
      number(reply.fields[p::kWelcomeInboxVersion], 2);
      number(reply.fields[p::kWelcomeInboxCapacity], Inbox::kCapacity);
    }
    if (messages_) {
      Snapshot current{};
      if (authority_.snapshot(current))
        messages_->channels(channel_set(current.settings.radio));
      number(reply.fields[p::kWelcomeMessageVersion], 1);
      number(reply.fields[p::kWelcomeMaxMessageBytes], 1024);
      number(reply.fields[p::kWelcomeMessageCapacity], MessageQueue::kCapacity);
    }
    if (discovery_) {
      number(reply.fields[p::kWelcomeLocationVersion], 1);
      number(reply.fields[p::kWelcomeDiscoveryVersion], 1);
      number(reply.fields[p::kWelcomeNodeCapacity], 32);
    }
    return true;
  }
  if (!active_ || !compatible_ || !same(request.fields[0], link_))
    return false;
  if (request.type == p::MessageType::Ping) {
    reply.type = p::MessageType::Pong;
    set(reply.fields[p::kPongLink], link_);
    set(reply.fields[p::kPongBoot], boot_);
    number(reply.fields[p::kPongRequest], request.fields[p::kPingRequest].number);
    return true;
  }
  if (request.type == p::MessageType::Discover || request.type == p::MessageType::NodeQuery) {
    if (!discovery_ || !synchronized_ || !same(request.fields[1], boot_) || !authority_.healthy())
      return false;
    if (request.type == p::MessageType::Discover) {
      const auto& field = request.fields[p::kDiscoverId];
      Text<75> id{};
      id.assign(field.text.data(), field.length);
      const auto action = request.fields[p::kDiscoverAction].number;
      const bool owns = owner_.length && id.length > owner_.length &&
                        id.bytes[owner_.length] == ':' &&
                        !std::memcmp(owner_.bytes.data(), id.bytes.data(), owner_.length);
      const auto result = action > 1 || !owns || (action && !admitted_)
                              ? DiscoveryResult{"rejected"}
                              : discovery_->request(owner_, id, action == 1, now_);
      reply.type = p::MessageType::DiscoveryStatus;
      set(reply.fields[p::kDiscoveryStatusLink], link_);
      set(reply.fields[p::kDiscoveryStatusBoot], boot_);
      set(reply.fields[p::kDiscoveryStatusId], id);
      literal(reply.fields[p::kDiscoveryStatusState], result.state);
      number(reply.fields[p::kDiscoveryStatusReplies], result.replies);
      number(reply.fields[p::kDiscoveryStatusSequence], result.sequence);
    } else {
      const auto generation = request.fields[p::kNodeQueryGeneration].number;
      const auto cursor = request.fields[p::kNodeQueryCursor].number;
      if (!generation && !cursor) {
        node_generation_ = discovery_->generation();
        node_count_ = discovery_->count();
        for (std::size_t i = 0; i < node_count_; ++i) {
          const auto* item = discovery_->peer(i);
          node_snapshot_[i] = {item->key, item->name, item->position, item->seen, item->repeater};
        }
      }
      const bool current = generation == node_generation_;
      const auto* peer = current && cursor < node_count_ ? &node_snapshot_[cursor] : nullptr;
      reply.type = p::MessageType::NodeReply;
      set(reply.fields[p::kNodeReplyLink], link_);
      set(reply.fields[p::kNodeReplyBoot], boot_);
      number(reply.fields[p::kNodeReplyRequest], request.fields[p::kNodeQueryRequest].number);
      number(reply.fields[p::kNodeReplyGeneration], node_generation_);
      number(reply.fields[p::kNodeReplyCursor], cursor);
      number(reply.fields[p::kNodeReplyTotal], node_count_);
      literal(reply.fields[p::kNodeReplyState], !generation && !cursor ? "head"
                                                : !current             ? "changed"
                                                : peer                 ? "item"
                                                                       : "missing");
      if (peer && generation) {
        char node[32]{}, nonce[33]{};
        std::snprintf(node, sizeof(node), "node-%016llx",
                      static_cast<unsigned long long>(peer->key.origin));
        // USB keeps its 32-digit form, so agents see the same field as before.
        std::snprintf(nonce, sizeof(nonce), "%032lx", static_cast<unsigned long>(peer->key.boot));
        literal(reply.fields[p::kNodeReplyNode], node);
        literal(reply.fields[p::kNodeReplyPeerBoot], nonce);
        number(reply.fields[p::kNodeReplyPeerSequence], peer->key.sequence);
        if (peer->position.source) {
          number(reply.fields[p::kNodeReplyPositionSource], peer->position.source);
          number(reply.fields[p::kNodeReplyLatitude], peer->position.latitude);
          number(reply.fields[p::kNodeReplyLongitude], peer->position.longitude);
          number(reply.fields[p::kNodeReplyPositionAgeMs], peer->position.age_ms);
        }
        if (peer->repeater)
          number(reply.fields[p::kNodeReplyRepeater], 1);
        set(reply.fields[p::kNodeReplyName], peer->name);
        number(reply.fields[p::kNodeReplyAgeMs],
               std::min<std::uint64_t>(now_ >= peer->seen ? now_ - peer->seen : 0, 0xffffffff));
      }
    }
    return true;
  }
  if (request.type == p::MessageType::LinkTest) {
    if (!link_test_ || !synchronized_ || !same(request.fields[p::kLinkTestBoot], boot_) ||
        !authority_.healthy())
      return false;
    const auto& field = request.fields[p::kLinkTestId];
    Text<75> id{};
    id.assign(field.text.data(), field.length);
    const auto action = request.fields[p::kLinkTestAction].number;
    const bool owns = owner_.length && id.length > owner_.length &&
                      id.bytes[owner_.length] == ':' &&
                      !std::memcmp(owner_.bytes.data(), id.bytes.data(), owner_.length);
    const auto result =
        action > 1 || !owns || (action && !admitted_)
            ? LinkTestResult{"rejected", "blocked"}
            : link_test_->request(id, action == 1,
                                  node_number(request.fields[p::kLinkTestDestination]), now_,
                                  request.fields[p::kLinkTestDetail].number == 1);
    reply.type = p::MessageType::LinkTestStatus;
    set(reply.fields[p::kLinkTestStatusLink], link_);
    set(reply.fields[p::kLinkTestStatusBoot], boot_);
    set(reply.fields[p::kLinkTestStatusId], id);
    literal(reply.fields[p::kLinkTestStatusState], result.state);
    number(reply.fields[p::kLinkTestStatusWaitMs], result.wait_ms);
    if (result.reason)
      literal(reply.fields[p::kLinkTestStatusReason], result.reason);
    if (!std::strcmp(result.state, "answered")) {
      number(reply.fields[p::kLinkTestStatusRoundTripMs], result.round_trip_ms);
      number(reply.fields[p::kLinkTestStatusHeardRssi], result.heard.rssi);
      number(reply.fields[p::kLinkTestStatusHeardSnr], result.heard.snr);
      number(reply.fields[p::kLinkTestStatusReplyRssi], result.reply.rssi);
      number(reply.fields[p::kLinkTestStatusReplySnr], result.reply.snr);
      if (result.detailed) {
        number(reply.fields[p::kLinkTestStatusUptime], result.health.uptime_s);
        number(reply.fields[p::kLinkTestStatusForwarded], result.health.forwarded);
        if (result.health.percent >= 0)
          number(reply.fields[p::kLinkTestStatusBatteryPercent], result.health.percent);
        if (result.health.millivolts > 0)
          number(reply.fields[p::kLinkTestStatusBatteryMv], result.health.millivolts);
      }
    }
    return true;
  }
  if (request.type == p::MessageType::UpdateRequest) {
    if (!updater_ || !synchronized_ || !same(request.fields[p::kUpdateRequestBoot], boot_))
      return false;
    const char* reason = nullptr;
    const auto action = request.fields[p::kUpdateRequestAction].number;
    crypto::Key sha256{};
    if (action > 5)
      reason = "unsupported";
    else if (action && !admitted_)
      reason = "blocked";
    else if (action == 1)
      reason = hex_key(request.fields[p::kUpdateRequestSha256], sha256)
                   ? updater_->begin(request.fields[p::kUpdateRequestSize].number, sha256,
                                     physical_, now_)
                   : "damaged";
    else if (action == 2)
      reason = updater_->finish(now_);
    else if (action == 3)
      updater_->cancel();
    else if (action >= 4)
      reason = updater_->allow(action == 4, physical_, now_);
    update_status(reply, request.fields[p::kUpdateRequestRequest].number, reason);
    return true;
  }
  if (request.type == p::MessageType::PairingRequest) {
    if (!pairing_ || !synchronized_ || !same(request.fields[p::kPairingRequestBoot], boot_))
      return false;
    reply.type = p::MessageType::PairingStatus;
    set(reply.fields[p::kPairingStatusLink], link_);
    set(reply.fields[p::kPairingStatusBoot], boot_);
    number(reply.fields[p::kPairingStatusRequest],
           request.fields[p::kPairingRequestRequest].number);
    // A paired phone must not be able to admit another device or read a passkey.
    if (!physical_ || !admitted_) {
      literal(reply.fields[p::kPairingStatusState], "refused");
      number(reply.fields[p::kPairingStatusSeconds], 0);
      number(reply.fields[p::kPairingStatusBonds], 0);
      return true;
    }
    if (request.fields[p::kPairingRequestOpen].number == 1)
      pairing_->open(now_);
    const auto view = pairing_->view(now_);
    literal(reply.fields[p::kPairingStatusState], view.state);
    number(reply.fields[p::kPairingStatusSeconds], view.seconds);
    number(reply.fields[p::kPairingStatusBonds], view.bonds);
    if (view.passkey >= 0)
      number(reply.fields[p::kPairingStatusPasskey], static_cast<std::uint32_t>(view.passkey));
    if (*view.name)
      literal(reply.fields[p::kPairingStatusName], view.name);
    return true;
  }
  if (request.type == p::MessageType::AddressLoad) {
    if (!addresses_ || !synchronized_ || !same(request.fields[p::kAddressLoadBoot], boot_))
      return false;
    // Memory only, like the team key, so any admitted agent may load them.
    const auto action = request.fields[p::kAddressLoadAction].number;
    const char* state = "ok";
    crypto::Key key{};
    if (!admitted_)
      state = "refused";
    else if (action == 0)
      addresses_->clear();
    else if (action > 2 || !hex_key(request.fields[p::kAddressLoadKey], key))
      state = "invalid";
    else if (action == 1) {
      const auto channel = request.fields[p::kAddressLoadChannel].number;
      if (!addresses_->set_channel(channel, key))
        state =
            channel && channel != 0xffffffffu ? "full" : "invalid";  // The app clears and retries.
    } else if (!addresses_->set_peer(node_number(request.fields[p::kAddressLoadNode]), key))
      state = "invalid";
    crypto::wipe(key.data(), key.size());
    reply.type = p::MessageType::AddressStatus;
    set(reply.fields[p::kAddressStatusLink], link_);
    set(reply.fields[p::kAddressStatusBoot], boot_);
    number(reply.fields[p::kAddressStatusRequest], request.fields[p::kAddressLoadRequest].number);
    literal(reply.fields[p::kAddressStatusState], state);
    number(reply.fields[p::kAddressStatusChannels], addresses_->channels());
    number(reply.fields[p::kAddressStatusPeople], addresses_->peers());
    return true;
  }
  if (request.type == p::MessageType::DeviceReset) {
    if (!resets_ || !synchronized_ || !same(request.fields[p::kDeviceResetBoot], boot_))
      return false;
    const auto action = request.fields[p::kDeviceResetAction].number;
    // Erasing can't be undone, so like changing keys it needs the cable or the board's button.
    const bool window = pairing_ && !std::strcmp(pairing_->view(now_).state, "open");
    const char* state = "ok";
    if (action != 1 && action != 2)
      state = "invalid";
    else if (!admitted_ || (action == 2 && !physical_ && !window))
      state = "refused";
    else if (resets_->action == ResetRequest::Action::None)
      *resets_ = {static_cast<ResetRequest::Action>(action), now_};
    reply.type = p::MessageType::DeviceResetStatus;
    set(reply.fields[p::kDeviceResetStatusLink], link_);
    set(reply.fields[p::kDeviceResetStatusBoot], boot_);
    number(reply.fields[p::kDeviceResetStatusRequest],
           request.fields[p::kDeviceResetRequest].number);
    literal(reply.fields[p::kDeviceResetStatusState], state);
    return true;
  }
  if (request.type == p::MessageType::NetworkQuery || request.type == p::MessageType::NetworkFill ||
      request.type == p::MessageType::TeamLoad || request.type == p::MessageType::NetworkErase ||
      request.type == p::MessageType::NetworkAdvance) {
    if (!network_ || !synchronized_ || !same(request.fields[1], boot_))
      return false;
    const auto number_at = request.fields[2].number;
    const char* state = "ok";
    // Replacing or erasing keys needs physical access: a cable, or the window opened with the
    // button. A paired phone must not be able to move a radio to another network.
    const bool window = pairing_ && !std::strcmp(pairing_->view(now_).state, "open");
    if (request.type == p::MessageType::NetworkFill) {
      crypto::Key relay{}, device{}, proof{}, cover{};
      const bool has_relay = request.fields[p::kNetworkFillRelayChain].present,
                 has_device = request.fields[p::kNetworkFillDeviceKey].present,
                 has_proof = request.fields[p::kNetworkFillProof].present,
                 has_cover = request.fields[p::kNetworkFillCover].present;
      if (!admitted_ || (!physical_ && !window))
        state = "refused";
      else if ((has_relay && !hex_key(request.fields[p::kNetworkFillRelayChain], relay)) ||
               (has_device && !hex_key(request.fields[p::kNetworkFillDeviceKey], device)) ||
               (has_proof && !hex_key(request.fields[p::kNetworkFillProof], proof)) ||
               (has_cover && !hex_key(request.fields[p::kNetworkFillCover], cover)))
        state = "invalid";
      else
        state = network_->fill(request.fields[p::kNetworkFillNetworkMode].number,
                               request.fields[p::kNetworkFillGeneration].number,
                               request.fields[p::kNetworkFillEpoch].number,
                               has_relay ? &relay : nullptr, has_device ? &device : nullptr,
                               has_proof ? &proof : nullptr, has_cover ? &cover : nullptr);
      crypto::wipe(relay.data(), relay.size());
      crypto::wipe(device.data(), device.size());
      crypto::wipe(cover.data(), cover.size());
    } else if (request.type == p::MessageType::TeamLoad) {
      // Any admitted agent may load it: the team key is memory only and changes no stored state.
      crypto::Key team{};
      if (!admitted_)
        state = "refused";
      else if (!hex_key(request.fields[p::kTeamLoadTeamChain], team))
        state = "invalid";
      else
        state = network_->load_team(request.fields[p::kTeamLoadGeneration].number,
                                    request.fields[p::kTeamLoadEpoch].number, team);
      crypto::wipe(team.data(), team.size());
    } else if (request.type == p::MessageType::NetworkAdvance) {
      // Rotation has to work over Bluetooth with no button press. The proof is the authority: only
      // an agent holding the team's seed has one for an epoch that has not started.
      crypto::Key proof{};
      if (!admitted_)
        state = "refused";
      else if (!hex_key(request.fields[p::kNetworkAdvanceProof], proof))
        state = "invalid";
      else
        state = network_->advance(request.fields[p::kNetworkAdvanceEpoch].number, proof);
    } else if (request.type == p::MessageType::NetworkErase) {
      state = !admitted_ || (!physical_ && !window) ? "refused" : network_->erase();
    }
    const auto view = network_->view();
    reply.type = p::MessageType::NetworkStatus;
    set(reply.fields[p::kNetworkStatusLink], link_);
    set(reply.fields[p::kNetworkStatusBoot], boot_);
    number(reply.fields[p::kNetworkStatusRequest], number_at);
    literal(reply.fields[p::kNetworkStatusState],
            !view.healthy && !std::strcmp(state, "ok") ? "storage-failed" : state);
    number(reply.fields[p::kNetworkStatusNetworkMode], view.mode);
    number(reply.fields[p::kNetworkStatusGeneration], view.generation);
    number(reply.fields[p::kNetworkStatusEpoch], view.epoch);
    number(reply.fields[p::kNetworkStatusTeamLoaded], view.team_loaded ? 1 : 0);
    if (*view.relay_fingerprint)
      literal(reply.fields[p::kNetworkStatusRelayFingerprint], view.relay_fingerprint);
    if (*view.team_fingerprint)
      literal(reply.fields[p::kNetworkStatusTeamFingerprint], view.team_fingerprint);
    if (*view.proof) {
      number(reply.fields[p::kNetworkStatusProvenEpoch], view.proven_epoch);
      literal(reply.fields[p::kNetworkStatusProof], view.proof);
    }
    return true;
  }
  if (request.type == p::MessageType::RadioQuery || request.type == p::MessageType::InboxQuery ||
      request.type == p::MessageType::InboxRead) {
    if (!synchronized_ || !same(request.fields[1], boot_))
      return false;
    if (request.type == p::MessageType::RadioQuery) {
      if (!radio_)
        return false;
      reply.type = p::MessageType::RadioStatus;
      set(reply.fields[p::kRadioStatusLink], link_);
      set(reply.fields[p::kRadioStatusBoot], boot_);
      number(reply.fields[p::kRadioStatusRequest], request.fields[p::kRadioQueryRequest].number);
      set(reply.fields[p::kRadioStatusState], radio_->state);
      set(reply.fields[p::kRadioStatusReason], radio_->reason);
      number(reply.fields[p::kRadioStatusHeapFree], radio_->heap_free);
      number(reply.fields[p::kRadioStatusStackFree], radio_->stack_free);
      number(reply.fields[p::kRadioStatusRevision], radio_->revision);
      number(reply.fields[p::kRadioStatusProbe], radio_->probe ? 1 : 0);
      number(reply.fields[p::kRadioStatusTransmitted], radio_->transmitted);
      number(reply.fields[p::kRadioStatusReceived], radio_->received);
      if (radio_->heard) {
        number(reply.fields[p::kRadioStatusLastRssi], radio_->signal.rssi);
        number(reply.fields[p::kRadioStatusLastSnr], radio_->signal.snr);
      }
      if (radio_->repeater) {
        number(reply.fields[p::kRadioStatusUptime], radio_->health.uptime_s);
        number(reply.fields[p::kRadioStatusForwarded], radio_->health.forwarded);
        if (radio_->health.percent >= 0)
          number(reply.fields[p::kRadioStatusBatteryPercent], radio_->health.percent);
        if (radio_->health.millivolts > 0)
          number(reply.fields[p::kRadioStatusBatteryMv], radio_->health.millivolts);
      }
      return true;
    }
    if (!inbox_)
      return false;
    if (request.type == p::MessageType::InboxQuery) {
      reply.type = p::MessageType::InboxHead;
      set(reply.fields[p::kInboxHeadLink], link_);
      set(reply.fields[p::kInboxHeadBoot], boot_);
      number(reply.fields[p::kInboxHeadRequest], request.fields[p::kInboxQueryRequest].number);
      number(reply.fields[p::kInboxHeadOldest], inbox_->oldest());
      number(reply.fields[p::kInboxHeadLatest], inbox_->latest());
      return true;
    }
    const auto sequence = request.fields[p::kInboxReadSequence].number;
    const auto part = request.fields[p::kInboxReadPart].number;
    const auto* item = inbox_->find(sequence);
    // An agent that has not declared it handles unknown payloads could stop reading its inbox on
    // one. It gets readable text in that message's place, with the same identity.
    static constexpr char kPlaceholder[] = "Unsupported message";
    const bool placeholder = item && !(agent_features_ & kAgentHandlesPayloads) &&
                             !mesh::readable_by_any_agent(item->bytes.data(), item->size);
    const auto* item_bytes = !item         ? nullptr
                             : placeholder ? reinterpret_cast<const std::uint8_t*>(kPlaceholder)
                                           : item->bytes.data();
    const std::size_t item_size = !item ? 0 : placeholder ? sizeof(kPlaceholder) - 1 : item->size;
    if (!item || part >= 32 || part * 32 >= item_size) {
      reply.type = p::MessageType::InboxMissing;
      set(reply.fields[p::kInboxMissingLink], link_);
      set(reply.fields[p::kInboxMissingBoot], boot_);
      number(reply.fields[p::kInboxMissingRequest], request.fields[p::kInboxReadRequest].number);
      number(reply.fields[p::kInboxMissingSequence], sequence);
      return true;
    }
    reply.type = p::MessageType::InboxItem;
    set(reply.fields[p::kInboxItemLink], link_);
    set(reply.fields[p::kInboxItemBoot], boot_);
    number(reply.fields[p::kInboxItemRequest], request.fields[p::kInboxReadRequest].number);
    number(reply.fields[p::kInboxItemSequence], sequence);
    set(reply.fields[p::kInboxItemOrigin], item->origin);
    set(reply.fields[p::kInboxItemMessageId], item->message_id);
    number(reply.fields[p::kInboxItemChannel], item->channel);
    number(reply.fields[p::kInboxItemPart], part);
    number(reply.fields[p::kInboxItemCount], (item_size + 31) / 32);
    set(reply.fields[p::kInboxItemDestination], item->destination);
    const auto remaining = item_size - part * 32;
    const auto size = remaining < 32 ? remaining : 32;
    auto& data = reply.fields[p::kInboxItemData];
    data.present = true;
    data.length = size * 2;
    constexpr char digits[] = "0123456789abcdef";
    for (std::size_t i = 0; i < size; ++i) {
      auto byte = item_bytes[part * 32 + i];
      data.text[2 * i] = digits[byte >> 4];
      data.text[2 * i + 1] = digits[byte & 15];
    }
    return true;
  }
  if (request.type == p::MessageType::Submit || request.type == p::MessageType::MessageQuery) {
    if (!messages_ || !same(request.fields[1], boot_) || !synchronized_)
      return false;
    if (!authority_.healthy()) {
      error(reply);
      reset();
      return true;
    }
    Text<75> id{};
    const auto& value = request.fields[2];
    id.assign(value.text.data(), value.length);
    MessageReceipt result{};
    if (request.type == p::MessageType::MessageQuery)
      result = messages_->query(id);
    else if (!admitted_) {
      result.state = MessageState::Rejected;
      result.reason.assign(reinterpret_cast<const std::uint8_t*>("owner-capacity"), 14);
    } else {
      const auto& data = request.fields[p::kSubmitData];
      std::array<std::uint8_t, 32> bytes{};
      auto nibble = [](std::uint8_t b) -> unsigned { return b <= '9' ? b - '0' : b - 'a' + 10; };
      for (std::size_t i = 0; i < data.length / 2; ++i)
        bytes[i] = (nibble(data.text[2 * i]) << 4) | nibble(data.text[2 * i + 1]);
      Text<64> destination{};
      const auto& dest = request.fields[p::kSubmitDestination];
      destination.assign(dest.text.data(), dest.length);
      result = messages_->submit(owner_, id, request.fields[p::kSubmitChannel].number, destination,
                                 request.fields[p::kSubmitPart].number,
                                 request.fields[p::kSubmitCount].number, bytes.data(),
                                 data.length / 2, now_, request.fields[p::kSubmitOpen].number == 1,
                                 request.fields[p::kSubmitTrace].number == 1);
    }
    reply.type = p::MessageType::MessageStatus;
    set(reply.fields[p::kMessageStatusLink], link_);
    set(reply.fields[p::kMessageStatusBoot], boot_);
    set(reply.fields[p::kMessageStatusId], id);
    literal(reply.fields[p::kMessageStatusState], message_state(result.state));
    number(reply.fields[p::kMessageStatusReceived], result.received);
    if (result.message_id.length)
      set(reply.fields[p::kMessageStatusMessageId], result.message_id);
    if (result.reason.length)
      set(reply.fields[p::kMessageStatusReason], result.reason);
    if (result.route)
      number(reply.fields[p::kMessageStatusRoute], result.route);
    if (result.path_key.length)
      set(reply.fields[p::kMessageStatusPathKey], result.path_key);
    if (result.path.length)
      set(reply.fields[p::kMessageStatusPath], result.path);
    return true;
  }
  if (request.type != p::MessageType::Sync && request.type != p::MessageType::Configure &&
      request.type != p::MessageType::Query)
    return false;
  if (!same(request.fields[1], boot_))
    return false;
  Snapshot snapshot{};
  if (!authority_.snapshot(snapshot)) {
    error(reply);
    reset();
    return true;
  }
  if (request.type == p::MessageType::Sync) {
    // Boards have no clock. MeshCore's messages carry the time, so the agent says what it is.
    if (radio_ && request.fields[p::kSyncTime].present) {
      radio_->unix_time = request.fields[p::kSyncTime].number;
      radio_->unix_time_at = now_;
    }
    // Alerts are for messages from here on. The agent reads what is already waiting by query.
    if (!synchronized_ && inbox_)
      alerted_ = inbox_->latest();
    reply.type = p::MessageType::Snapshot;
    set(reply.fields[p::kSnapshotLink], link_);
    set(reply.fields[p::kSnapshotBoot], boot_);
    number(reply.fields[p::kSnapshotRequest], request.fields[p::kSyncRequest].number);
    number(reply.fields[p::kSnapshotSequence], snapshot.revision);
    number(reply.fields[p::kSnapshotRevision], snapshot.revision);
    literal(reply.fields[p::kSnapshotRegion], snapshot.settings.region == Region::Unset ? "UNSET"
                                              : snapshot.settings.region == Region::Us  ? "US"
                                                                                        : "EU");
    set(reply.fields[p::kSnapshotLabel], snapshot.settings.label);
    const auto& radio = snapshot.settings.radio;
    literal(reply.fields[p::kSnapshotRadioMode], radio.mode == RadioMode::Off       ? "off"
                                                 : radio.mode == RadioMode::Receive ? "receive"
                                                                                    : "mesh");
    number(reply.fields[p::kSnapshotTxLevel], static_cast<unsigned>(radio.level));
    number(reply.fields[p::kSnapshotTxBoost], radio.boost ? 1 : 0);
    number(reply.fields[p::kSnapshotRelay], radio.relay ? 1 : 0);
    set(reply.fields[p::kSnapshotChannels], radio.channels);
    format_channel_ids(reply.fields[p::kSnapshotChannelIds], radio);
    literal(reply.fields[p::kSnapshotPreset], mesh::preset_name(radio.profile));
    if (discovery_) {
      number(reply.fields[p::kSnapshotBeacon], snapshot.settings.discovery.beacon);
      number(reply.fields[p::kSnapshotRespond], snapshot.settings.discovery.respond);
      number(reply.fields[p::kSnapshotBeaconInterval], snapshot.settings.discovery.interval);
    }
    if (discovery_) {
      const auto& position = snapshot.settings.position;
      number(reply.fields[p::kSnapshotShareLocation], position.share);
      number(reply.fields[p::kSnapshotPositionSource], position.source);
      number(reply.fields[p::kSnapshotLatitude], position.latitude);
      number(reply.fields[p::kSnapshotLongitude], position.longitude);
    }
    number(reply.fields[p::kSnapshotScreenTimeout], snapshot.settings.screen.timeout);
    number(reply.fields[p::kSnapshotScreenWake], snapshot.settings.screen.wake);
    number(reply.fields[p::kSnapshotLedEnabled], snapshot.settings.led);
    if (radio_ && radio_->other_networks)
      number(reply.fields[p::kSnapshotOtherNetworks], snapshot.settings.other_networks);
    number(reply.fields[p::kSnapshotRepeater], snapshot.settings.repeater);
    synchronized_ = true;
    return true;
  }
  Text<75> id{};
  const auto& id_field = request.fields[2];
  id.assign(id_field.text.data(), id_field.length);
  Result result{Outcome::Rejected, snapshot.revision};
  if (request.type == p::MessageType::Query)
    result = authority_.query(id);
  else {
    Command command{};
    const bool owns = owner_.length && id.length > owner_.length &&
                      id.bytes[owner_.length] == ':' &&
                      std::memcmp(id.bytes.data(), owner_.bytes.data(), owner_.length) == 0;
    if (synchronized_ && admitted_ && owns && decode_command(request, command) &&
        (!command.has_position || discovery_) && command.settings.region != Region::Eu &&
        (!command.has_radio || !command.settings.radio.boost || (radio_ && radio_->tx_boost)) &&
        (!command.has_other_networks || (radio_ && radio_->other_networks))) {
      result = authority_.apply(command);
      Snapshot current{};
      if (messages_ && result.outcome == Outcome::Committed && authority_.snapshot(current)) {
        if (radio_changed(snapshot.settings, current.settings))
          messages_->quiesce();
        messages_->channels(channel_set(current.settings.radio));
      }
    }
  }
  reply.type = p::MessageType::Result;
  set(reply.fields[p::kResultLink], link_);
  set(reply.fields[p::kResultBoot], boot_);
  set(reply.fields[p::kResultId], id);
  literal(reply.fields[p::kResultOutcome], outcome(result.outcome));
  number(reply.fields[p::kResultRevision], result.revision);
  if (!authority_.healthy())
    fault_ = true;
  return true;
}
}  // namespace reaper::device
