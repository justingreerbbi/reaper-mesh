#include "mesh_service.hpp"
#include <cstring>
#include <cstdio>
#include <limits>
namespace d = reaper::device;
namespace m = reaper::mesh;
namespace r = reaper::radio;
namespace {
template <std::size_t N>
void literal(d::Text<N>& text, const char* value) {
  text.assign(reinterpret_cast<const std::uint8_t*>(value), std::strlen(value));
}
bool changed(const d::Settings& a, const d::Settings& b) {
  return a.region != b.region || a.radio.mode != b.radio.mode || a.radio.level != b.radio.level ||
         a.radio.boost != b.radio.boost || a.radio.profile != b.radio.profile ||
         a.radio.relay != b.radio.relay || a.radio.channels.bytes != b.radio.channels.bytes ||
         a.radio.channel_ids != b.radio.channel_ids || a.other_networks != b.other_networks ||
         a.repeater != b.repeater;
}
std::uint64_t destination(const d::Text<64>& text) {
  if (text.length == 9 && !std::memcmp(text.bytes.data(), "broadcast", 9))
    return m::kBroadcast;
  std::size_t start = 0;
  // Earlier firmware named 48-bit nodes heltec- and 12 hex digits; agents may still hold that form.
  if (text.length == 19 && !std::memcmp(text.bytes.data(), "heltec-", 7))
    start = 7;
  else if (text.length == 21 && !std::memcmp(text.bytes.data(), "node-", 5))
    start = 5;
  else
    return 0;
  std::uint64_t value = 0;
  for (std::size_t i = start; i < text.length; ++i) {
    auto b = text.bytes[i];
    unsigned digit;
    if (b >= '0' && b <= '9')
      digit = b - '0';
    else if (b >= 'a' && b <= 'f')
      digit = b - 'a' + 10;
    else
      return 0;
    value = (value << 4) | digit;
  }
  return value == m::kBroadcast ? 0 : value;
}
m::MessageKey key(const d::Text<64>& id, std::uint64_t node, std::uint32_t boot) {
  m::MessageKey k{};
  k.origin = node;
  k.boot = boot;
  std::size_t split = 0;
  while (split < id.length && id.bytes[split] != '_')
    ++split;
  std::uint64_t number = 0;
  for (std::size_t i = split + 1; i < id.length; ++i) {
    if (id.bytes[i] < '0' || id.bytes[i] > '9')
      return {};
    number = number * 10 + id.bytes[i] - '0';
    if (number > 0xffffffff)
      return {};
  }
  k.sequence = number;
  return k;
}
// A hidden message's ID starts with 1, so an open one that copies its numbers can't be mistaken for
// it, and agents that drop repeats by ID never drop the real one.
d::Text<64> message_id(const m::MessageKey& key, bool hidden) {
  char id[64]{};
  // USB keeps its 32-digit form, so agents see the same message ID shape as before.
  std::snprintf(id, sizeof(id), "%c%031lx_%lu", hidden ? '1' : '0',
                static_cast<unsigned long>(key.boot), static_cast<unsigned long>(key.sequence));
  d::Text<64> value{};
  literal(value, id);
  return value;
}
// The same form the boards use for themselves and discovery reports: node- and 16 hex digits.
d::Text<64> origin(std::uint64_t node) {
  char id[64]{};
  std::snprintf(id, sizeof(id), "node-%016llx", static_cast<unsigned long long>(node));
  d::Text<64> value{};
  literal(value, id);
  return value;
}
d::Text<64> broadcast_destination() {
  d::Text<64> value{};
  literal(value, "broadcast");
  return value;
}
void increment(std::uint32_t& n) {
  if (n < std::numeric_limits<std::uint32_t>::max())
    ++n;
}
}  // namespace
#ifdef REAPER_OTHER_NETWORKS
namespace {
// The number this radio uses on Meshtastic. It isn't the node ID, or the chip's number that
// Meshtastic itself uses, so what a person does there can't be matched to them here by number.
std::uint32_t other_network_id(std::uint64_t node) {
  static constexpr char kLabel[] = "reaper other networks";
  const reaper::crypto::Slice part{reinterpret_cast<const std::uint8_t*>(&node), sizeof(node)};
  reaper::crypto::Key digest{};
  std::uint32_t id = 0;
  if (reaper::crypto::hmac_sha256(reinterpret_cast<const std::uint8_t*>(kLabel), sizeof(kLabel) - 1,
                                  &part, 1, digest))
    std::memcpy(&id, digest.data(), sizeof(id));
  // Low numbers and all ones are reserved there.
  return id < 4 || id == 0xffffffff ? 4 : id;
}
}  // namespace
#endif
MeshService::MeshService(d::MessageQueue& messages, d::Inbox& inbox, d::RadioInfo& info,
                         d::Network& network, d::Text<64> device, std::uint32_t boot,
                         const reaper::crypto::Key& seed, std::uint64_t node, bool verified)
    : messages_(messages),
      inbox_(inbox),
      info_(info),
      network_(network),
      device_(device),
      boot_(boot),
      nonce_seed_(seed),
      node_(node),
      antenna_verified_(verified),
#if defined(REAPER_T1000_E)
      radio_(bus_, reaper::board::kRadioWiring),
#else
      radio_(bus_),
#endif
      mesh_(node),
      discovery_(node, boot),
      link_test_(node, boot)
#ifdef REAPER_OTHER_NETWORKS
      ,
      other_(other_network_id(node), seed)
#endif
{
  literal(info_.state, "off");
  literal(info_.reason, "radio-off");
  info_.tx_boost = Driver::kHasBoost;
#ifdef REAPER_OTHER_NETWORKS
  info_.other_networks = true;
#endif
}
void MeshService::begin() {
  mesh_.link().seed(nonce_seed_);
  info_.probe =
      bus_.begin() && radio_.configure(m::kDefaultProfile, m::TxLevel::Low, false, false, false);
  radio_.stop();
  if (!info_.probe) {
    char reason[64]{};
    std::snprintf(reason, sizeof(reason), "probe-%02x-mode%u-status%u-errors%04x",
                  bus_.last_command(), radio_.chip_mode(), radio_.command_status(),
                  radio_.device_errors());
    literal(info_.state, "fault");
    literal(info_.reason, reason);
  }
#if defined(REAPER_OTHER_NETWORKS) && defined(ESP_PLATFORM)
  else if (!radio_.begin())
    info_.other_networks = false;
#endif
}
#ifdef REAPER_OTHER_NETWORKS
// Messages from other networks go to the inbox as Public ones, under a name for the network they
// came from. They have no claim on the space of a message sent to this board.
void MeshService::hear_others(std::uint64_t now, bool attached) {
  m::OtherFrame frame{};
  static m::OtherMessage message;
  while (radio_.take_other(frame)) {
    increment(info_.received);
    if (!other_.receive(frame.net, frame.bytes.data(), frame.size, now, message) ||
        (!attached && inbox_.next_replaces_own()))
      continue;
    const bool meshtastic = message.net == m::Net::Meshtastic;
    char from[32]{}, id[32]{};
    std::snprintf(from, sizeof(from), "%s-%08lx", meshtastic ? "meshtastic" : "meshcore",
                  static_cast<unsigned long>(message.sender));
    std::snprintf(id, sizeof(id), "%s-%08lx", meshtastic ? "mt" : "mc",
                  static_cast<unsigned long>(message.id));
    d::Text<64> sender{}, message_id{};
    literal(sender, from);
    literal(message_id, id);
    inbox_.append(sender, message_id, broadcast_destination(), 0, message.text.data(),
                  message.size);
  }
}
// Only what a person typed on Public goes out. Everything an agent sends for its own use starts
// with "RM" and a capital letter, and some of it is secret if pasted by mistake.
void MeshService::send_public(const d::MessageRecord& message, std::uint64_t now) {
  const auto* bytes = message.bytes.data();
  const bool own_format =
      message.size > 2 && bytes[0] == 'R' && bytes[1] == 'M' && bytes[2] >= 'A' && bytes[2] <= 'Z';
  if (!sharing_ || message.channel || own_format ||
      !reaper::protocol::valid_message_text(bytes, message.size))
    return;
  char name[65]{};
  std::memcpy(name, settings_.label.bytes.data(), settings_.label.length);
  const auto time =
      info_.unix_time
          ? info_.unix_time + static_cast<std::uint32_t>((now - info_.unix_time_at) / 1000)
          : 0;
  other_.send(bytes, message.size, name, time, now);
}
#endif
void MeshService::sent(bool success, std::uint64_t now) {
  if (sender_ == Sender::Discovery)
    discovery_.complete_tx(success, now);
  else if (sender_ == Sender::LinkTest)
    link_test_.complete_tx(success, now);
#ifdef REAPER_OTHER_NETWORKS
  else if (sender_ == Sender::Other)
    other_.complete_tx(success, now);
#endif
  else
    mesh_.complete_tx(success, now);
}
void MeshService::tick(const d::Snapshot* stored, std::uint64_t now, bool attached) {
  // Everything below works by the effective settings. The stored ones are only for the agent.
  d::Snapshot working{};
  if (stored)
    working = {d::effective(stored->settings), stored->revision};
  const auto* snapshot = stored ? &working : nullptr;
  info_.repeater =
      snapshot && snapshot->settings.repeater && snapshot->settings.region == d::Region::Us;
  info_.health.uptime_s = static_cast<std::uint32_t>(now / 1000);
  info_.health.forwarded = mesh_.forwarded();
  link_test_.health(info_.repeater ? &info_.health : nullptr);
  // A repeater says it is there when asked, with no agent attached (D90).
  const bool present = attached || info_.repeater;
  // New keys cancel everything queued under the old ones, then the radio restarts below.
  if (applied_network_ != network_.revision()) {
    applied_network_ = network_.revision();
    if (configured_)
      messages_.quiesce();
    mesh_.quiesce();
    link_test_.quiesce();
    network_.apply(mesh_.link());
    configured_ = false;
  }
  // An epoch change is not a new key: messages in flight carry on across it.
  network_.sync(mesh_.link());
  // Relaying needs only the radio. Sending anything of its own also needs the team key.
  const auto may_transmit = [this] { return boot_ && radio_.healthy() && antenna_verified_; };
  const auto may_originate = [&] { return may_transmit() && mesh_.link().can_originate(); };
  discovery_.policy(snapshot ? &snapshot->settings : nullptr,
                    snapshot && present && may_originate(), now);
  if (!snapshot) {
    radio_.stop();
    mesh_.quiesce();
    link_test_.quiesce();
    if (pending_ || tx_) {
      sent(false, now);
    }
    pending_ = tx_ = false;
    literal(info_.state, "blocked");
    literal(info_.reason, "storage-unavailable");
    return;
  }
  info_.revision = snapshot->revision;
  const bool discovery_changed =
      configured_ && (!d::same_position(settings_.position, snapshot->settings.position) ||
                      settings_.label.bytes != snapshot->settings.label.bytes ||
                      settings_.discovery.beacon != snapshot->settings.discovery.beacon ||
                      settings_.discovery.respond != snapshot->settings.discovery.respond ||
                      settings_.discovery.interval != snapshot->settings.discovery.interval);
  if (discovery_changed && sender_ == Sender::Discovery && (pending_ || tx_)) {
    radio_.stop();
    discovery_.complete_tx(false, now);
    pending_ = tx_ = false;
    configured_ = false;
  }
  // A radio chip that stopped answering is set up again from nothing. Until now it stayed silent
  // until someone changed a setting or restarted the board.
  const bool wanted = snapshot->settings.region == d::Region::Us &&
                      snapshot->settings.radio.mode != d::RadioMode::Off;
  if (!wanted || (info_.probe && radio_.healthy())) {
    working_at_ = now;
    retry_at_ = now + kRetryMs;
    silent_ = false;
  } else if (configured_ && info_.probe) {
    if (!silent_) {
      silent_ = true;
      increment(stopped_);
      stopped_at_ = bus_.last_command();
    }
    if (now >= retry_at_) {
      retry_at_ = now + kRetryMs;
      messages_.quiesce();
      link_test_.quiesce();
      configured_ = false;
    }
  }
  const bool policy_changed = configured_ && changed(settings_, snapshot->settings);
  if (!configured_ || policy_changed) {
    if (policy_changed) {
      messages_.quiesce();
      link_test_.quiesce();
    }
    if (pending_ || tx_) {
      sent(false, now);
    }
    pending_ = tx_ = false;
    radio_.stop();
    mesh_.quiesce();
    settings_ = snapshot->settings;
    configured_ = true;
    mesh_.policy(
        settings_.radio.relay && settings_.radio.mode == d::RadioMode::Mesh && antenna_verified_,
        d::channel_set(settings_.radio), settings_.radio.profile, info_.repeater);
    messages_.deadline(m::radio_timing(settings_.radio.profile).deadline_ms);
    const bool receive =
        settings_.region == d::Region::Us && settings_.radio.mode != d::RadioMode::Off;
#ifdef REAPER_OTHER_NETWORKS
    // A team's Public stays inside the team, and Fast has no time to look elsewhere.
    sharing_ = receive && settings_.other_networks && info_.other_networks &&
               network_.mode() == d::NetworkMode::Open &&
               settings_.radio.profile == m::kLongProfile;
    if (!sharing_)
      other_.clear();
#endif
    if (receive && info_.probe)
      radio_.configure(settings_.radio.profile, settings_.radio.level, settings_.radio.boost, true,
                       settings_.radio.mode == d::RadioMode::Mesh && antenna_verified_
#ifdef REAPER_OTHER_NETWORKS
                       ,
                       sharing_
#endif
      );
  }
  if (!info_.probe) {
    literal(info_.state, "fault");
  } else if (settings_.radio.mode == d::RadioMode::Off || settings_.region != d::Region::Us) {
    literal(info_.state, "off");
    literal(info_.reason, "radio-off");
  } else if (!radio_.healthy()) {
    literal(info_.state, "fault");
    literal(info_.reason, "radio-driver-fault");
  } else {
    literal(info_.state, radio_.transmitting() ? "transmitting" : "receiving");
    literal(info_.reason, settings_.radio.mode == d::RadioMode::Receive ? "receive-only"
                          : !antenna_verified_                          ? "antenna-unconfirmed"
                          : !boot_                                      ? "frame-keys-unavailable"
                          : network_.mode() == d::NetworkMode::Unset    ? "network-not-chosen"
                          : info_.repeater                              ? "repeater"
                          : !mesh_.link().can_originate()               ? "team-key-needed"
                                                                        : "ready");
  }
  discovery_.policy(&snapshot->settings, present && may_originate(), now);
  // Boards answer link tests with no agent attached. An answer leaves room for a full message
  // frame, except under Boost's limit, which has no room for both.
  const std::uint32_t spare =
      settings_.radio.boost
          ? 0
          : m::airtime_us(m::kMaxPacketBytes, m::radio_profile(settings_.radio.profile));
  link_test_.policy(
      may_originate() && settings_.radio.mode == d::RadioMode::Mesh, settings_.radio.profile,
      {radio_.wait_ms(now, m::kLinkTestFrameBytes),
       radio_.wait_ms(now, m::kLinkReplyFrameBytes, spare),
       radio_.wait_ms(now, m::kLinkReplyFrameBytes,
                      spare + m::airtime_us(m::kLinkReplyFrameBytes,
                                            m::radio_profile(settings_.radio.profile)))},
      now,
      // On a team only teammates can ask. In Open mode anyone could, to learn that this radio is
      // near.
      mesh_.link().sealed() || settings_.discovery.respond);
  settings_.position = snapshot->settings.position;
  settings_.discovery = snapshot->settings.discovery;
  settings_.label = snapshot->settings.label;
  mesh_.tick(now);
  auto event = radio_.poll(now);
  if (event.tx_done) {
    sent(event.tx_success, now);
    tx_ = false;
    if (event.tx_success)
      increment(info_.transmitted);
  }
#ifdef REAPER_TEST_RELAYED_ONLY
  // Desk relay test build only (tools/hardware-relay-smoke.ts). A frame that still has all its
  // hops came straight from its sender, so ignoring it leaves only copies a relay forwarded.
  // Boards on one desk all hear each other; this makes the relay the only path.
  if (event.received) {
    m::FrameRoute route{};
    if (m::parse_route(event.bytes.data(), event.size, route) && route.hops == route.limit)
      event.received = false;
  }
#endif
  if (event.received) {
    increment(info_.received);
    info_.heard = true;
    info_.signal = event.signal;
    m::Packet control{};
    const auto result = mesh_.receive(event.bytes.data(), event.size, now, control, event.signal);
    if (result == m::Received::Control) {
      if (control.kind == m::PacketKind::LinkTest || control.kind == m::PacketKind::LinkTestReply)
        link_test_.receive(control, event.signal, now);
      else
        discovery_.receive(control, now, mesh_.link().sealed());
    } else if (result == m::Received::Proof) {
      // Forwarded only when it was news, so each radio sends each proof at most once.
      std::uint16_t epoch = 0;
      if (mesh_.link().epoch_of(event.bytes.data(), epoch) &&
          network_.hear_proof(epoch, m::frame_proof(event.bytes.data()), mesh_.link(), now))
        mesh_.forward(event.bytes.data(), event.size, now);
    }
    network_.sync(mesh_.link());
  }
#ifdef REAPER_OTHER_NETWORKS
  if (sharing_)
    hear_others(now, attached);
#endif
#ifdef REAPER_SHARE_COUNTS
  // Shown for 12 seconds of every minute, because apps only send while the reason is ready.
  if (sharing_ && now / 4000 % 15 < 3) {
    char text[64]{};
    const auto net = now / 4000 % 15;
    const auto c = radio_.counts(static_cast<m::Net>(net));
    std::snprintf(text, sizeof(text), "net%u-looks%lu-hits%lu-empty%lu-frames%lu",
                  static_cast<unsigned>(net), static_cast<unsigned long>(c.looks),
                  static_cast<unsigned long>(c.hits), static_cast<unsigned long>(c.empty),
                  static_cast<unsigned long>(c.frames));
    literal(info_.reason, text);
  }
#endif
  std::uint16_t announced = 0;
  reaper::crypto::Key announced_proof{};
  if (network_.take_announcement(announced, announced_proof))
    mesh_.send_proof(announced, announced_proof, now);
  const auto& incoming = mesh_.incoming();
  for (std::size_t i = 0; i < incoming.size(); ++i) {
    const auto& item = incoming[i];
    if (!item.used || !item.complete)
      continue;
    inbox_.append(
        origin(item.key.origin), message_id(item.key, item.hidden),
        item.destination == m::kBroadcast ? broadcast_destination() : origin(item.destination),
        item.channel, item.bytes.data(), item.size);
    mesh_.release(i);
  }
  for (const auto& message : messages_.records()) {
    // Before the outcome below, so an app that hears of one hears of both. The names can also come
    // after it, when another copy of the acknowledgment was faster.
    if (message.used && message.trace && !message.path_key.length && message.message_id.length) {
      const auto identity = key(message.message_id, node_, boot_);
      for (const auto& item : mesh_.outgoing())
        if (item.used && item.traced && item.key == identity)
          messages_.traced(message.message_id, item.path.data(), item.path.size(),
                           item.names.data(), item.named);
    }
    if (!message.used ||
        (message.state != d::MessageState::Queued && message.state != d::MessageState::Transmitted))
      continue;
    const auto target = destination(message.destination);
    if (target == node_) {
      if (inbox_.append(device_, message.message_id, message.destination, message.channel,
                        message.bytes.data(), message.size))
        messages_.local_accept(message.message_id);
      else
        messages_.fail(message.message_id, "inbox-unavailable");
      continue;
    }
    if (!target) {
      messages_.fail(message.message_id, "invalid-destination");
      continue;
    }
    if (info_.repeater || !may_originate() || settings_.radio.mode != d::RadioMode::Mesh) {
      char reason[65]{};
      std::memcpy(reason, info_.reason.bytes.data(), info_.reason.length);
      messages_.fail(message.message_id, reason);
      continue;
    }
    const auto identity = key(message.message_id, node_, boot_);
    const m::Outbound* known = nullptr;
    for (const auto& item : mesh_.outgoing())
      if (item.used && item.key == identity) {
        known = &item;
        break;
      }
    if (!known) {
      // Fails closed: without its address key, a message would show who it is from and for.
      const auto& known_by = mesh_.link().addresses();
      if (message.channel ? !known_by.has_channel(message.channel)
                          : target != m::kBroadcast && !message.open && !known_by.has_peer(target))
        messages_.fail(message.message_id, "address-needed");
      else if (!mesh_.enqueue(identity, target, message.channel, message.bytes.data(), message.size,
                              now, message.open, message.trace))
        messages_.fail(message.message_id, "mesh-capacity");
#ifdef REAPER_OTHER_NETWORKS
      else if (target == m::kBroadcast)
        send_public(message, now);
#endif
    } else if (known->state == m::SendState::Failed)
      messages_.fail(message.message_id, "delivery-unconfirmed");
    else if (known->state == m::SendState::Transmitted ||
             known->state == m::SendState::Acknowledged) {
      messages_.transmitted(message.message_id, now);
      if (known->state == m::SendState::Acknowledged)
        messages_.acknowledge(message.message_id, message.destination, now,
                              known->routed ? 1u + known->relays : 0u);
    }
  }
  if (may_transmit() && settings_.radio.mode == d::RadioMode::Mesh && !tx_) {
    if (!pending_) {
      sender_ = Sender::Mesh;
      m::Packet report{};
      if (mesh_.next_tx(now, frame_)) {
        pending_ = true;
        pending_at_ = now;
      } else if (link_test_.next_tx(now, report, &mesh_.link().addresses()) ||
                 discovery_.next_tx(now, report)) {
        sender_ =
            report.kind == m::PacketKind::LinkTest || report.kind == m::PacketKind::LinkTestReply
                ? Sender::LinkTest
                : Sender::Discovery;
        if (mesh_.link().seal(report, frame_)) {
          pending_ = true;
          pending_at_ = now;
        } else {
          sent(false, now);
        }
      }
    }
    if (pending_) {
      if (sender_ == Sender::Mesh
              ? now - pending_at_ >= m::radio_timing(settings_.radio.profile).pending_ms
              : now >= (sender_ == Sender::Discovery ? discovery_.flight_deadline()
                                                     : link_test_.flight_deadline())) {
        sent(false, now);
        pending_ = false;
      } else {
        const auto result = radio_.transmit(frame_.bytes.data(), frame_.size, now);
        if (result == r::Start::Started) {
          tx_ = true;
          pending_ = false;
        } else if (result == r::Start::Rejected || result == r::Start::Fault) {
          sent(false, now);
          pending_ = false;
        }
      }
    }
#ifdef REAPER_OTHER_NETWORKS
    // This network's own traffic goes first.
    const auto* other = sharing_ && !pending_ && !tx_ ? other_.next_tx(now) : nullptr;
    if (other) {
      sender_ = Sender::Other;
      const auto result = radio_.transmit_other(*other, now);
      if (result == r::Start::Started)
        tx_ = true;
      else if (result != r::Start::Wait)
        sent(false, now);
    }
#endif
  }
}
