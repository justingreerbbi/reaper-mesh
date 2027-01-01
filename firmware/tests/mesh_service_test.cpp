#include "mesh_service.hpp"
#include <algorithm>
#include <iostream>
#include <map>
#include <string>
#include <vector>
#include <cstring>
#include <cstdlib>
namespace d = reaper::device;
namespace m = reaper::mesh;
#define CHECK(v)                                              \
  do {                                                        \
    if (!(v)) {                                               \
      std::cerr << "line " << __LINE__ << ": " << #v << '\n'; \
      return 1;                                               \
    }                                                         \
  } while (false)
static bool failure = false, transmitted = false;
static std::uint16_t irq = 0;
static std::vector<std::uint8_t> received, sent;
static std::array<std::uint8_t, 3> packet_status{};
static unsigned modulation = 0;
bool RadioBus::begin() {
  device_ = this;
  failed_ = failure;
  transaction_ = {};
  tx_.fill(0);
  rx_.fill(0);
  (void)transaction_;
  return device_ && !failed_;
}
bool RadioBus::ready(std::uint32_t) {
  return true;
}
bool RadioBus::reset() {
  return !failure;
}
void RadioBus::off() {}
void RadioBus::pause(std::uint32_t) {}
#ifdef REAPER_OTHER_NETWORKS
void RadioBus::wait(std::uint32_t) {}
void RadioBus::wake() {}
#endif
bool RadioBus::transfer(const std::uint8_t* tx, std::uint8_t* rx, std::size_t size) {
  last_command_ = tx[0];
  if (failure)
    return false;
  std::memset(rx, 0, size);
  static std::map<unsigned, std::uint8_t> registers;
  const unsigned address = tx[1] << 8 | tx[2];
  if (tx[0] == 0x0d)
    for (std::size_t i = 3; i < size; ++i)
      registers[address + i - 3] = tx[i];
  if (tx[0] == 0x1d)
    for (std::size_t i = 4; i < size; ++i)
      rx[i] = registers[address + i - 4];
  if (tx[0] == 0xc0)
    rx[1] = 0x24;
  if (tx[0] == 0x12) {
    rx[2] = irq >> 8;
    rx[3] = irq;
  }
  if (tx[0] == 0x02)
    irq = 0;
  if (tx[0] == 0x0e && size > 2)
    sent.assign(tx + 2, tx + size);
  if (tx[0] == 0x8b)
    modulation = tx[1];
  if (tx[0] == 0x14)
    std::memcpy(rx + 2, packet_status.data(), 3);
  if (tx[0] == 0x83)
    transmitted = true;
  if (tx[0] == 0xc5)
    irq |= 0x80;  // The channel check finds nothing.
  if (tx[0] == 0x13) {
    rx[2] = received.size();
    rx[3] = 0;
  }
  if (tx[0] == 0x1e && size >= 3 + received.size())
    std::memcpy(rx + 3, received.data(), received.size());
  return true;
}
struct MemorySectors final : d::KeySectors {
  std::array<std::array<std::uint8_t, 4096>, 2> sectors{};
  MemorySectors() {
    for (auto& sector : sectors)
      sector.fill(0xff);
  }
  bool read(unsigned sector, std::uint8_t* out, std::size_t size) override {
    std::memcpy(out, sectors[sector].data(), size);
    return true;
  }
  bool erase(unsigned sector) override {
    sectors[sector].fill(0xff);
    return true;
  }
  bool write(unsigned sector, const std::uint8_t* bytes, std::size_t size) override {
    std::memcpy(sectors[sector].data(), bytes, size);
    return true;
  }
};
template <std::size_t N>
d::Text<N> text(const char* str) {
  d::Text<N> t{};
  t.assign(reinterpret_cast<const std::uint8_t*>(str), std::strlen(str));
  return t;
}
// Plays the part of another Open mode radio.
m::FrameLink& air() {
  static m::FrameLink link = [] {
    m::FrameLink made;
    reaper::crypto::Key seed{};
    seed.fill(9);
    made.seed(seed);
    if (!made.use_open_mode())
      std::abort();
    return made;
  }();
  return link;
}
void inject(const m::Packet& p) {
  m::Frame frame{};
  if (!air().seal(p, frame))
    std::abort();
  received.assign(frame.bytes.begin(), frame.bytes.begin() + frame.size);
  irq = 2;
}
bool opened(m::Packet& p) {
  return air().receive(sent.data(), sent.size(), p) == m::FrameResult::Opened;
}
int main(int argc, char** argv) {
  if (argc != 2)
    return 2;
  const std::string scenario = argv[1];
  const auto device = text<64>("node-0000000000000001");
  const auto boot = text<64>("2a00000000000000000000000000000000");
  const std::uint32_t boot_counter = 42;
  reaper::crypto::Key nonce_seed{};
  nonce_seed.fill(5);
  d::MessageQueue messages(scenario == "identity" ? d::boot_identity(boot_counter) : boot);
  d::Inbox inbox;
  d::RadioInfo info{};
  MemorySectors key_sectors;
  d::Network network(key_sectors);
  network.begin();
  if (scenario != "unset" && scenario != "teamrelay" && scenario != "rotation")
    network.fill(1, 0, 0, nullptr, nullptr, nullptr, nullptr);  // Open mode.
  MeshService service(messages, inbox, info, network, device,
                      scenario == "noboot" ? 0 : boot_counter, nonce_seed, 1,
                      scenario == "tx" || scenario == "policy" || scenario == "discovery" ||
                          scenario == "privacy" || scenario == "noboot" || scenario == "identity" ||
                          scenario == "unset" || scenario == "teamrelay" ||
                          scenario == "detached" || scenario == "rotation" ||
                          scenario == "linktest" || scenario == "longrange" ||
                          scenario == "networks" || scenario == "route" || scenario == "repeater");
  service.begin();
  CHECK(info.probe);
  d::Snapshot config{};
  config.settings.region = d::Region::Us;
  if (scenario != "local")
    config.settings.radio.mode = d::RadioMode::Mesh;
  service.tick(&config, 0);
  if (scenario == "detached") {
    // With no agent attached, a radio sends no beacons and answers no discovery requests.
    config.settings.discovery.beacon = true;
    config.settings.discovery.respond = true;
    service.tick(&config, 1, false);
    service.tick(&config, 400000, false);
    CHECK(!transmitted);
    m::Packet request{};
    request.kind = m::PacketKind::Discover;
    request.key.origin = 2;
    request.key.boot = 2;
    request.key.sequence = 1;
    request.destination = m::kBroadcast;
    request.count = 1;
    request.size = request.total = 2;
    request.bytes[0] = 1;
    inject(request);
    service.tick(&config, 400001, false);
    service.tick(&config, 406000, false);
    CHECK(!transmitted);
    // The first beacon follows once an agent attaches and an interval passes.
    service.tick(&config, 406001, true);
    service.tick(&config, 806001, true);
    CHECK(transmitted);
    std::cout << "ok detached\n";
    return 0;
  }
#ifdef REAPER_OTHER_NETWORKS
  if (scenario == "networks") {
    CHECK(info.other_networks && !service.radio().sharing());
    unsigned submitted = 0;
    const auto submit = [&](const char* body, const char* to, std::uint64_t now) {
      const auto id = "agent:" + std::to_string(++submitted);
      return messages
                 .submit(text<64>("agent"), text<75>(id.c_str()), 0, text<64>(to), 0, 1,
                         reinterpret_cast<const std::uint8_t*>(body), std::strlen(body), now, true)
                 .state == d::MessageState::Queued;
    };
    // Runs the radio until everything is sent, and counts the frames on each network.
    std::uint64_t now = 10;
    std::array<std::vector<std::vector<std::uint8_t>>, 3> frames{};
    const auto run = [&] {
      for (auto& list : frames)
        list.clear();
      for (unsigned i = 0; i < 400; ++i, now += 10) {
        transmitted = false;
        service.tick(&config, now);
        if (transmitted) {
          frames[modulation == 7 ? 2 : sent[0] == 0xff ? 1 : 0].push_back(sent);
          irq = 1;
        }
        service.radio().run(now);
      }
    };
    // Off, Public stays on this network.
    CHECK(submit("hello", "broadcast", now));
    run();
    CHECK(frames[0].size() == 1 && frames[1].empty() && frames[2].empty());
    config.settings.other_networks = true;
    config.settings.label = text<64>("Base");
    ++config.revision;
    service.tick(&config, now);
    CHECK(service.radio().sharing());
    CHECK(submit("hello again", "broadcast", now));
    run();
    // Its name goes to Meshtastic along with the first message.
    CHECK(frames[0].size() == 1 && frames[1].size() == 2 && frames[2].size() == 1);
    m::OtherNetworks stranger(77, nonce_seed);
    m::OtherMessage message{};
    const auto& core = frames[2][0];
    CHECK(stranger.receive(m::Net::MeshCore, core.data(), core.size(), 1, message));
    CHECK(std::string(message.text.begin(), message.text.begin() + message.size) ==
          "Base: hello again");
    // Nothing else leaves: not a direct message, a map item or a code pasted by mistake.
    CHECK(submit("secret", "node-0000000000000009", now));
    CHECK(submit("RMAP1:{}", "broadcast", now) && submit("RMTEAM2.abc", "broadcast", now));
    run();
    CHECK(frames[0].size() >= 3 && frames[1].empty() && frames[2].empty());
    // What strangers say on Public reaches the inbox, once, with their network's name.
    m::OtherFrame frame{};
    CHECK(m::OtherNetworks::meshcore_text(reinterpret_cast<const std::uint8_t*>("hi"), 2, "Ann", 5,
                                          frame));
    const auto deliver = [&](unsigned network) {
      for (unsigned i = 0; i < 6; ++i, now += 10) {
        service.radio().run(now);
        if ((modulation == 7 ? 2u : 1u) == network) {
          irq = 0x180;  // A signal, and then the frame.
          service.radio().run(now + 1);
          received.assign(frame.bytes.begin(), frame.bytes.begin() + frame.size);
          irq = 2;
          service.radio().run(now + 2);
          service.tick(&config, now + 3);
          return true;
        }
      }
      return false;
    };
    const auto before = inbox.latest();
    CHECK(deliver(2) && inbox.latest() == before + 1);
    const auto* item = inbox.find(inbox.latest());
    CHECK(item && !item->channel && item->size == 7 &&
          !std::memcmp(item->bytes.data(), "Ann: hi", 7));
    CHECK(!std::memcmp(item->origin.bytes.data(), "meshcore-", 9) && item->origin.length == 17);
    CHECK(deliver(2) && inbox.latest() == before + 1);
    // With no agent attached, strangers cannot push out messages sent to this board.
    for (unsigned i = 0; i < d::Inbox::kCapacity; ++i) {
      CHECK(!inbox.next_replaces_own());
      const auto id = "own-" + std::to_string(i);
      const std::uint8_t body = 'x';
      CHECK(inbox.append(text<64>("node-0000000000000002"), text<64>(id.c_str()),
                         text<64>("broadcast"), 0, &body, 1));
    }
    CHECK(inbox.next_replaces_own());
    // A team's Public stays inside the team, and so does everything else on Fast.
    config.settings.radio.profile = m::kFastProfile;
    ++config.revision;
    service.tick(&config, now);
    CHECK(!service.radio().sharing());
    std::cout << "ok networks\n";
    return 0;
  }
#endif
  if (scenario == "route") {
    // The second message follows the route the first one found, and the agent is told so. A person
    // who is barely heard gets no route, so the driver's signal reading has to reach the mesh.
    config.settings.radio.profile = m::kFastProfile;
    ++config.revision;
    service.tick(&config, 1);
    reaper::crypto::Key between{}, seed{};
    between.fill(0x31);
    seed.fill(9);
    std::uint64_t now = 1;
    std::uint32_t number = 0;
    for (const bool weak : {false, true}) {
      const std::uint64_t node = weak ? 10 : 9;
      ++seed[0];
      ++between[0];  // Each person has their own key.
      m::Mesh them(node, true);
      them.link().seed(seed);
      them.policy(true, {}, m::kFastProfile);
      CHECK(them.link().use_open_mode() && them.link().addresses().set_peer(1, between) &&
            service.addresses().set_peer(node, between));
      packet_status = {100, std::uint8_t(weak ? -28 : 40), 100};  // In quarters of a decibel.
      for (const bool second : {false, true}) {
        const auto id = text<75>(("agent:" + std::to_string(++number)).c_str());
        const std::uint8_t body[] = {'h', 'i'};
        messages.submit(text<64>("agent"), id, 0,
                        text<64>(weak ? "node-000000000000000a" : "node-0000000000000009"), 0, 1,
                        body, sizeof(body), now, false, second);
        for (unsigned i = 0; i < 3000 && messages.query(id).state != d::MessageState::Acknowledged;
             ++i) {
          transmitted = false;
          service.tick(&config, now += 10);
          if (transmitted) {
            them.receive(sent.data(), sent.size(), now, m::make_signal(-80, 40));
            irq = 1;
            continue;
          }
          them.tick(now);
          m::Frame answer{};
          if (them.next_tx(now, answer)) {
            them.complete_tx(true, now);
            received.assign(answer.bytes.begin(), answer.bytes.begin() + answer.size);
            irq = 2;
          }
        }
        CHECK(messages.query(id).state == d::MessageState::Acknowledged);
        CHECK(messages.query(id).route == (second && !weak ? 1u : 0u));
        // Only the second asks for its way, which was straight there. A weak link is still a way.
        CHECK(messages.query(id).path_key.length == (second ? 64u : 0u));
        CHECK(!messages.query(id).path.length);
      }
    }
    std::cout << "ok route\n";
    return 0;
  }
  if (scenario == "longrange") {
    // The radio is set up for the stored preset, and a change of preset cancels what was queued.
    CHECK(info.reason.length == 5 && modulation == 11);
    const std::uint8_t body[] = {'h', 'i'};
    CHECK(messages
              .submit(text<64>("agent"), text<75>("agent:1"), 0, text<64>("node-0000000000000009"),
                      0, 1, body, sizeof(body), 1, true)
              .state == d::MessageState::Queued);
    service.tick(&config, 1);
    CHECK(transmitted);
    // Its 0.3 s frame, and rounds that are far enough apart, need more than Fast's minute.
    irq = 1;
    service.tick(&config, 400);
    transmitted = false;
    messages.tick(61000);
    service.tick(&config, 4500);
    CHECK(!transmitted);
    service.tick(&config, 7600);
    CHECK(transmitted && messages.query(text<75>("agent:1")).state == d::MessageState::Transmitted);
    config.settings.radio.profile = m::kFastProfile;
    ++config.revision;
    service.tick(&config, 7700);
    CHECK(modulation == 7 && messages.query(text<75>("agent:1")).state == d::MessageState::Failed);
    std::cout << "ok longrange\n";
    return 0;
  }
  if (scenario == "burst") {
    // Many messages within two minutes all reach the inbox, each once (hardware lost most of them).
    std::uint64_t now = 1;
    for (std::uint32_t i = 1; i <= 100; ++i) {
      m::Packet heard{};
      heard.key.origin = 2;
      heard.key.boot = 7;
      heard.key.sequence = i;
      heard.destination = i % 2 ? m::kBroadcast : 1;
      heard.count = 1;
      heard.total = heard.size = 2;
      heard.bytes.fill('x');
      for (int copy = 0; copy < 2; ++copy) {
        inject(heard);
        service.tick(&config, now += 500);
        CHECK(inbox.latest() == i);
      }
    }
    std::cout << "ok burst\n";
    return 0;
  }
  if (scenario == "repeater") {
    // Whatever the settings say, and with no agent attached.
    config.settings.radio.mode = d::RadioMode::Off;
    config.settings.discovery.beacon = true;
    config.settings.repeater = true;
    config.settings.label = text<64>("Ridge");
    ++config.revision;
    const auto reason = [&](const char* value) {
      return info.reason.length == std::strlen(value) &&
             !std::memcmp(info.reason.bytes.data(), value, info.reason.length);
    };
    // Runs with nobody attached until something is sent, and lets that finish.
    std::uint64_t now = 0;
    const auto sends = [&](std::uint64_t from, std::uint64_t until) {
      transmitted = false;
      for (now = from; now < until && !transmitted; now += 10)
        service.tick(&config, now, false);
      if (!transmitted)
        return false;
      irq = 1;
      service.tick(&config, now, false);
      service.tick(&config, now + 1, false);
      return true;
    };
    service.tick(&config, 1, false);
    service.tick(&config, 400000, false);
    CHECK(info.repeater && reason("repeater") && !transmitted);  // It never announces itself.
    // It passes on a message for everyone, and keeps none of it.
    m::Packet message{};
    message.kind = m::PacketKind::Data;
    message.key = {2, 7, 1};
    message.destination = m::kBroadcast;
    message.hops = 3;
    message.count = 1;
    message.size = message.total = 2;
    message.bytes[0] = 'h';
    message.bytes[1] = 'i';
    inject(message);
    m::Packet heard{};
    CHECK(sends(400001, 404000) && opened(heard) && heard.key == message.key && heard.hops == 2);
    CHECK(info.health.forwarded == 1 && !inbox.latest());
    // One for the repeater itself is not confirmed, because nobody will read it.
    message.destination = 1;
    ++message.key.sequence;
    inject(message);
    CHECK(!sends(404010, 408000) && !inbox.latest());
    // It gives its name to someone who asks who is near, and says that it is a repeater.
    m::Packet request{};
    request.kind = m::PacketKind::Discover;
    request.key = {2, 7, 3};
    request.destination = m::kBroadcast;
    request.count = 1;
    request.size = request.total = 2;
    request.bytes[0] = 1;
    inject(request);
    CHECK(sends(408010, 416000) && opened(heard) && heard.kind == m::PacketKind::Presence &&
          heard.bytes[0] == 3 && heard.bytes[1] == 5 && m::from_repeater(heard));
    // It answers a check with how it is.
    info.health.percent = 90;
    m::Packet check{};
    check.kind = m::PacketKind::LinkTest;
    check.key = {2, 7, 4};
    check.destination = 1;
    check.count = 1;
    check.size = check.total = 1;
    check.bytes[0] = 2;
    inject(check);
    CHECK(sends(420000, 421000) && opened(heard) && heard.size == m::kLinkReportBytes &&
          heard.bytes[12] == 90 && heard.bytes[18] == 1);
    transmitted = false;
    // Its agent can't write from it, and is told why.
    const std::uint8_t body = 'x';
    messages.submit(text<64>("agent"), text<75>("agent:1"), 0, text<64>("broadcast"), 0, 1, &body,
                    1, 421002, true);
    service.tick(&config, 421002, true);
    CHECK(messages.query(text<75>("agent:1")).state == d::MessageState::Failed && !transmitted);
    // A radio chip that stops answering is set up again, with nobody there.
    failure = true;
    service.tick(&config, 421100, false);
    service.tick(&config, 421200, false);
    CHECK(!service.radio().healthy() && !service.restart_due(900000, false));
    CHECK(service.radio_faults().stopped == 1 && service.radio_faults().command == 0x12);
    failure = false;
    service.tick(&config, 440000, false);
    CHECK(!service.radio().healthy());
    service.tick(&config, 451300, false);
    service.tick(&config, 451400, false);
    CHECK(service.radio().healthy() && reason("repeater"));
    CHECK(service.radio_faults().stopped == 1);  // Each time counts once, however long it lasts.
    // If it never comes back, the board restarts, but not while someone is connected to it.
    failure = true;
    for (now = 452000; now < 1060000; now += 5000)
      service.tick(&config, now, false);
    CHECK(service.restart_due(1060000, false) && !service.restart_due(1060000, true));
    CHECK(service.radio_faults().stopped == 2);
    failure = false;
    // Off, it is an ordinary radio again, with the settings it had.
    config.settings.repeater = false;
    ++config.revision;
    service.tick(&config, 1100000, false);
    CHECK(!info.repeater && reason("radio-off") && !service.restart_due(9000000, false));
    std::cout << "ok repeater\n";
    return 0;
  }
  if (scenario == "linktest") {
    // The board answers a test with no agent attached, and says how well it heard it.
    packet_status = {200, std::uint8_t(-40), 236};
    m::Packet test{};
    test.kind = m::PacketKind::LinkTest;
    test.key = {2, 7, 9};
    test.destination = 1;
    test.count = 1;
    test.size = test.total = test.bytes[0] = 1;
    // Unless this radio lets others find it, it answers only people it knows (D77).
    inject(test);
    service.tick(&config, 5, false);
    CHECK(!transmitted);
    reaper::crypto::Key between{};
    between.fill(0x31);
    CHECK(service.addresses().set_peer(2, between) && air().addresses().set_peer(1, between));
    air().self(2);
    test.hidden = true;
    ++test.key.sequence;
    inject(test);
    service.tick(&config, 8, false);
    m::Packet known{};
    CHECK(transmitted && opened(known) && known.hidden && sent.size() == m::kLinkTestFrameBytes &&
          known.kind == m::PacketKind::LinkTestReply && known.bytes[5] == 10);
    irq = 1;
    service.tick(&config, 700, false);
    service.addresses().clear();
    config.settings.discovery.respond = true;
    ++config.revision;
    service.tick(&config, 5900, false);
    transmitted = false;
    test.hidden = false;
    test.key.sequence = 11;
    inject(test);
    service.tick(&config, 6000, false);
    m::Packet answer{};
    CHECK(transmitted && opened(answer) && answer.kind == m::PacketKind::LinkTestReply);
    CHECK(sent.size() == m::kLinkReplyFrameBytes && answer.destination == 2 &&
          answer.bytes[1] == 7 && answer.bytes[5] == 11 && answer.bytes[9] == 82 &&
          answer.bytes[10] == 88 && answer.bytes[11] == 5);
    CHECK(info.heard && info.signal.rssi == 82 && info.signal.snr == 88);
    irq = 1;
    service.tick(&config, 6400, false);
    // And runs one of its own, which goes to no inbox and no message record.
    transmitted = false;
    CHECK(!std::strcmp(service.link_test().request(text<75>("agent:1"), true, 2, 11500).state,
                       "queued"));
    service.tick(&config, 11501);
    m::Packet own{};
    CHECK(transmitted && opened(own) && own.kind == m::PacketKind::LinkTest &&
          sent.size() == m::kMinPacketBytes + m::kLinkTestBytes);
    irq = 1;
    service.tick(&config, 11810);
    m::Packet reply{};
    reply.kind = m::PacketKind::LinkTestReply;
    reply.key = {2, 7, 12};
    reply.destination = 1;
    reply.count = 1;
    reply.size = reply.total = 12;
    reply.bytes[0] = 1;
    reply.bytes[1] = boot_counter;
    reply.bytes[5] = static_cast<std::uint8_t>(own.key.sequence);
    reply.bytes[9] = 90;
    reply.bytes[10] = 100;
    inject(reply);
    service.tick(&config, 12200);
    const auto result = service.link_test().request(text<75>("agent:1"), false, 0, 12200);
    CHECK(!std::strcmp(result.state, "answered") && result.heard.rssi == 90 &&
          result.reply.rssi == 82 && result.round_trip_ms == 390);
    CHECK(inbox.latest() == 0);
    std::cout << "ok linktest\n";
    return 0;
  }
  if (scenario == "rotation") {
    config.settings.radio.profile = m::kFastProfile;
    // A member radio with a message on air when the epoch moves under it.
    using Key = reaper::crypto::Key;
    Key relay_chain{}, device_key{}, team_chain{}, start{}, cover{};
    cover.fill(0x15);
    const auto epoch_of = [&](const std::vector<std::uint8_t>& bytes) {
      std::uint16_t epoch = 0;
      return m::read_epoch(cover, bytes.data(), epoch) ? int(epoch) : -1;
    };
    relay_chain.fill(0x11);
    device_key.fill(0x12);
    team_chain.fill(0x13);
    std::array<Key, 4> proofs{};
    proofs[3].fill(0x14);
    for (std::size_t i = 3; i > 0; --i)
      CHECK(m::previous_proof(proofs[i], proofs[i - 1]));
    CHECK(!std::strcmp(network.fill(2, 1, 0, &relay_chain, &device_key, &proofs[0], &cover), "ok"));
    CHECK(!std::strcmp(network.load_team(1, 0, team_chain), "ok"));
    config.settings.radio.relay = true;
    ++config.revision;
    service.tick(&config, 2);
    CHECK(info.reason.length == 5);  // ready
    const std::uint8_t body[] = {'h', 'i'};
    CHECK(messages
              .submit(text<64>("agent"), text<75>("agent:2"), 0, text<64>("node-0000000000000009"),
                      0, 1, body, sizeof(body), 3, true)
              .state == d::MessageState::Queued);
    transmitted = false;
    service.tick(&config, 3);
    service.tick(&config, 200);
    CHECK(transmitted);
    irq = 1;  // Its transmission finishes.
    service.tick(&config, 201);
    CHECK(messages.query(text<75>("agent:2")).state == d::MessageState::Transmitted);
    // Agent advances. Nothing is cancelled, and the proof goes out on air.
    CHECK(!std::strcmp(network.advance(1, proofs[1]), "ok"));
    sent.clear();
    transmitted = false;
    service.tick(&config, 202);
    service.tick(&config, 400);
    CHECK(transmitted && sent.size() == m::kProofFrameBytes && sent[0] == m::kNetworkFrameByte);
    CHECK(epoch_of(sent) == 1 && sent[1] == 0x77);  // Epoch 1 with seven hops to go.
    CHECK(messages.query(text<75>("agent:2")).state == d::MessageState::Transmitted);
    irq = 1;
    service.tick(&config, 401);
    // The radio's next frames use the new epoch, and a retry of that same message is one of them.
    sent.clear();
    transmitted = false;
    service.tick(&config, 4300);
    CHECK(transmitted && sent[0] == m::kFrameByte && epoch_of(sent) == 1);
    irq = 1;
    service.tick(&config, 4301);
    // A proof from another radio: forwarded once when new, and never when it is old news.
    m::FrameLink other;
    Key seed{};
    seed.fill(7);
    other.seed(seed);
    Key chain_2 = relay_chain;
    CHECK(m::ratchet_chain(chain_2) && m::ratchet_chain(chain_2));
    CHECK(other.set_chains(chain_2, 2, nullptr, 2, cover));
    m::Frame proof{};
    CHECK(other.seal_proof(2, proofs[2], 3, proof));
    received.assign(proof.bytes.begin(), proof.bytes.begin() + proof.size);
    irq = 2;
    sent.clear();
    transmitted = false;
    service.tick(&config, 4302);
    CHECK(network.view().proven_epoch == 2 && network.view().epoch == 2);
    service.tick(&config, 4500);
    CHECK(transmitted && sent.size() == m::kProofFrameBytes && sent[1] == 0x32);
    CHECK(std::equal(sent.begin() + 2, sent.end(), proof.bytes.begin() + 2));
    irq = 1;
    service.tick(&config, 4501);
    received.assign(proof.bytes.begin(), proof.bytes.begin() + proof.size);
    irq = 2;
    sent.clear();
    transmitted = false;
    service.tick(&config, 5000);
    service.tick(&config, 5200);
    CHECK(sent.size() != m::kProofFrameBytes);
    // A forged proof with a valid relay tag does nothing, and is not forwarded.
    Key bogus{};
    bogus.fill(0x55);
    CHECK(other.seal_proof(2, bogus, 3, proof));
    Key chain_3 = chain_2;
    CHECK(m::ratchet_chain(chain_3));
    CHECK(other.set_chains(chain_3, 3, nullptr, 3, cover));
    CHECK(other.seal_proof(3, bogus, 3, proof));
    received.assign(proof.bytes.begin(), proof.bytes.begin() + proof.size);
    irq = 2;
    sent.clear();
    service.tick(&config, 5300);
    service.tick(&config, 5500);
    CHECK(network.view().proven_epoch == 2 && sent.size() != m::kProofFrameBytes);
    (void)start;
    std::cout << "ok rotation\n";
    return 0;
  }
  if (scenario == "privacy") {
    config.settings.position = {true, 1, 900000000, 1800000000};
    config.settings.discovery.beacon = true;
    service.tick(&config, 1);
    service.tick(&config, 400000);
    CHECK(transmitted);
    m::Packet report{};
    CHECK(opened(report) && report.bytes[0] == 2);
    config.settings.position.share = false;
    ++config.revision;
    transmitted = false;
    service.tick(&config, 400001);
    CHECK(!transmitted);
    // No TX_DONE is needed to stop an old control flight; the next beacon is name-only.
    service.tick(&config, 800000);
    CHECK(transmitted);
    CHECK(opened(report) && report.bytes[0] == 1);
    std::cout << "ok privacy\n";
    return 0;
  }
  if (scenario == "discovery") {
    config.settings.discovery.respond = true;
    service.tick(&config, 1);
    const auto result =
        service.discovery().request(text<64>("agent"), text<75>("agent:1"), true, 2);
    CHECK(result.sequence);
    service.tick(&config, 2);
    CHECK(transmitted);
    m::Packet request{};
    CHECK(opened(request) && request.kind == m::PacketKind::Discover && !request.hops);
    irq = 1;
    service.tick(&config, 3);
    m::Packet response{};
    response.kind = m::PacketKind::Presence;
    response.key.origin = 2;
    response.key.boot = 2;
    response.key.sequence = 1;
    response.destination = 1;
    response.count = 1;
    response.size = response.total = 14;
    response.bytes[0] = 1;
    response.bytes[1] = 4;
    std::memcpy(response.bytes.data() + 2, "Peer", 4);
    response.bytes[6] = boot_counter;
    response.bytes[10] = result.sequence;
    inject(response);
    service.tick(&config, 4);
    CHECK(service.discovery().count() == 1 &&
          service.discovery().query(text<75>("agent:1"), 4).replies == 1);
    CHECK(inbox.latest() == 0 && info.transmitted == 1);
    std::cout << "ok discovery\n";
    return 0;
  }
  // The legacy heltec- form of a 48-bit node ID is still accepted as a destination.
  const auto destination = scenario == "local" ? device : text<64>("heltec-000000000002");
  const std::uint8_t body[] = {'h', 'i'};
  auto result = messages.submit(text<64>("agent"), text<75>("agent:1"), 0, destination, 0, 1, body,
                                sizeof(body), 1, scenario != "sealed");
  CHECK(result.state == d::MessageState::Queued);
  service.tick(&config, 1);
  if (scenario == "local") {
    CHECK(messages.query(text<75>("agent:1")).state == d::MessageState::Acknowledged);
    CHECK(inbox.latest() == 1 && inbox.find(1)->size == 2 && info.transmitted == 0 && !transmitted);
    service.tick(&config, 2);
    CHECK(inbox.latest() == 1);
  } else if (scenario == "gate") {
    CHECK(messages.query(text<75>("agent:1")).state == d::MessageState::Failed && !transmitted);
    CHECK(info.state.length == 9 && info.reason.length == 19);  // receiving, antenna-unconfirmed
  } else if (scenario == "tx") {
    CHECK(transmitted && messages.query(text<75>("agent:1")).state == d::MessageState::Queued);
    irq = 1;
    service.tick(&config, 2);
    CHECK(info.transmitted == 1 &&
          messages.query(text<75>("agent:1")).state == d::MessageState::Transmitted);
    m::Packet ack{};
    ack.kind = m::PacketKind::Ack;
    ack.key.origin = 1;
    ack.key.boot = boot_counter;
    ack.key.sequence = 1;
    ack.destination = 2;
    ack.hops = 3;
    inject(ack);
    service.tick(&config, 3);
    CHECK(messages.query(text<75>("agent:1")).state == d::MessageState::Acknowledged);
    CHECK(info.received == 1);
  } else if (scenario == "identity") {
    // Agents on both ends correlate a message by ID, so a receiver must rebuild the sender's ID.
    m::Packet frame{};
    CHECK(transmitted && opened(frame));
    const auto id = messages.query(text<75>("agent:1")).message_id;
    CHECK(id.length);
    m::Packet heard = frame;
    heard.key.origin = 2;
    heard.destination = 1;
    irq = 1;
    service.tick(&config, 2);
    inject(heard);
    service.tick(&config, 3);
    const auto* item = inbox.find(inbox.latest());
    CHECK(item);
    CHECK(item->message_id.length == id.length &&
          !std::memcmp(item->message_id.bytes.data(), id.bytes.data(), id.length));
    // Every board names a sender node- and 16 hex digits, never by its make.
    const auto named = [](const d::Text<64>& value, const char* expected) {
      return value.length == std::strlen(expected) &&
             !std::memcmp(value.bytes.data(), expected, value.length);
    };
    CHECK(named(item->origin, "node-0000000000000002"));
    CHECK(named(item->destination, "node-0000000000000001"));
  } else if (scenario == "unset") {
    // A radio with no network chosen sends nothing and hears nothing.
    CHECK(messages.query(text<75>("agent:1")).state == d::MessageState::Failed && !transmitted);
    CHECK(info.reason.length == 18);  // network-not-chosen
    m::Packet ack{};
    ack.kind = m::PacketKind::Ack;
    ack.key.origin = 2;
    ack.key.boot = 2;
    ack.key.sequence = 1;
    ack.destination = 3;
    ack.hops = 3;
    inject(ack);
    service.tick(&config, 2);
    service.tick(&config, 200);
    CHECK(!transmitted);
    // Choosing Open mode brings it up.
    CHECK(!std::strcmp(network.fill(1, 0, 0, nullptr, nullptr, nullptr, nullptr), "ok"));
    service.tick(&config, 201);
    CHECK(info.reason.length == 5);  // ready
  } else if (scenario == "teamrelay") {
    // With relay keys but no team key: it relays, and sends nothing of its own.
    reaper::crypto::Key relay_chain{}, device_key{}, team_chain{}, proof{}, cover{};
    cover.fill(0x15);
    relay_chain.fill(0x11);
    device_key.fill(0x12);
    team_chain.fill(0x13);
    proof.fill(0x14);
    CHECK(!std::strcmp(network.fill(2, 1, 0, &relay_chain, &device_key, &proof, &cover), "ok"));
    config.settings.radio.relay = true;
    ++config.revision;
    service.tick(&config, 2);
    CHECK(info.reason.length == 15);  // team-key-needed
    CHECK(messages.query(text<75>("agent:1")).state == d::MessageState::Failed);
    CHECK(!transmitted);
    m::FrameLink member;
    reaper::crypto::Key seed{};
    seed.fill(3);
    member.seed(seed);
    CHECK(member.set_chains(relay_chain, 0, &team_chain, 0, cover));
    m::Packet heard{};
    heard.key.origin = 2;
    heard.key.boot = 2;
    heard.key.sequence = 1;
    heard.destination = 3;
    heard.hops = 2;
    heard.count = 1;
    heard.size = heard.total = 2;
    heard.bytes[0] = 'h';
    heard.bytes[1] = 'i';
    m::Frame frame{};
    CHECK(member.seal(heard, frame));
    received.assign(frame.bytes.begin(), frame.bytes.begin() + frame.size);
    irq = 2;
    service.tick(&config, 3);
    CHECK(info.received == 1 && inbox.latest() == 0);
    service.tick(&config, 200);
    CHECK(transmitted);
    // Everything but the hop count is the original frame.
    CHECK(sent.size() == frame.size && sent[1] == 0x21);
    CHECK(sent[0] == frame.bytes[0] &&
          std::equal(sent.begin() + 2, sent.end(), frame.bytes.begin() + 2));
    // Loading the team key lets it read and send.
    irq = 1;
    service.tick(&config, 201);
    CHECK(!std::strcmp(network.load_team(1, 0, team_chain), "ok"));
    service.tick(&config, 202);
    CHECK(info.reason.length == 5);  // ready
    heard.key.sequence = 2;
    heard.destination = 1;
    CHECK(member.seal(heard, frame));
    received.assign(frame.bytes.begin(), frame.bytes.begin() + frame.size);
    irq = 2;
    service.tick(&config, 203);
    CHECK(inbox.latest() == 1);
  } else if (scenario == "noboot") {
    // Without a saved boot counter, nothing goes out.
    CHECK(messages.query(text<75>("agent:1")).state == d::MessageState::Failed && !transmitted);
    CHECK(info.reason.length == 22);  // frame-keys-unavailable
  } else if (scenario == "policy") {
    CHECK(transmitted);
    config.settings.radio.mode = d::RadioMode::Off;
    ++config.revision;
    service.tick(&config, 2);
    CHECK(messages.query(text<75>("agent:1")).state == d::MessageState::Failed);
    irq = 1;
    service.tick(&config, 3);
    CHECK(info.transmitted == 0);
  } else
    return 3;
  std::cout << "ok " << scenario << '\n';
}
