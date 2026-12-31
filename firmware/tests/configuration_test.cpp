#include "reaper/configuration.hpp"
#include <cstdlib>
#include <cstring>
#include <iostream>
#include <string>

namespace d = reaper::device;
namespace p = reaper::protocol;
#define CHECK(expression)                                                     \
  do {                                                                        \
    if (!(expression)) {                                                      \
      std::cerr << "failed line " << __LINE__ << ": " << #expression << '\n'; \
      return 1;                                                               \
    }                                                                         \
  } while (false)

template <std::size_t N>
d::Text<N> text(const std::string& value) {
  d::Text<N> result{};
  if (!result.assign(reinterpret_cast<const std::uint8_t*>(value.data()), value.size()))
    std::abort();
  return result;
}
struct Store : d::Storage {
  std::array<std::uint8_t, d::kMaxRecord> data{};
  std::size_t size = 0;
  unsigned writes = 0;
  bool failed_read = false;
  bool uncertain_writes_next = false;
  bool copy_uncertain = false;
  bool definite_failure = false;
  bool observed_old_state = false;
  d::Configuration* observe = nullptr;
  d::ReadStatus read(std::uint8_t* output, std::size_t capacity,
                     std::size_t& length) noexcept override {
    length = 0;
    if (failed_read || size > capacity)
      return d::ReadStatus::Failed;
    if (!size)
      return d::ReadStatus::Missing;
    std::memcpy(output, data.data(), size);
    length = size;
    return d::ReadStatus::Loaded;
  }
  d::CommitStatus commit(const std::uint8_t* input, std::size_t length) noexcept override {
    ++writes;
    if (observe) {
      d::Snapshot current{};
      observed_old_state = observe->snapshot(current) && current.revision == 0;
    }
    if (definite_failure)
      return d::CommitStatus::NotCommitted;
    if (!uncertain_writes_next || copy_uncertain) {
      if (length > data.size())
        std::abort();
      std::memcpy(data.data(), input, length);
      size = length;
    }
    return uncertain_writes_next ? d::CommitStatus::Indeterminate : d::CommitStatus::Committed;
  }
};
d::Command command(std::uint32_t sequence = 1, std::uint32_t revision = 0,
                   std::string label = "changed", std::string owner = "agent-A") {
  d::Command result{};
  result.id = text<75>(owner + ":" + std::to_string(sequence));
  result.boot = text<64>("boot-A");
  result.expected_revision = revision;
  result.settings.region = d::Region::Us;
  result.settings.label = text<64>(label);
  return result;
}

// A record as firmware before v0.13.0 wrote it: each version adds a section, and power is a level
// from version 7 on. Those boards only had Fast, so the preset byte is always 1.
std::size_t earlier_record(unsigned version, const d::Settings& settings, std::uint8_t power,
                           std::array<std::uint8_t, d::kMaxRecord>& out) {
  std::size_t size = 0;
  const auto byte = [&](unsigned value) { out[size++] = static_cast<std::uint8_t>(value); };
  const auto word = [&](std::uint32_t value) {
    for (unsigned i = 0; i < 4; ++i)
      byte(value >> (8 * i) & 0xff);
  };
  byte('R'), byte('C'), byte(version), word(7);
  byte(static_cast<unsigned>(settings.region)), byte(settings.label.length);
  for (std::size_t i = 0; i < settings.label.length; ++i)
    byte(settings.label.bytes[i]);
  if (version >= 2) {
    byte(static_cast<unsigned>(settings.radio.mode)), byte(power), byte(settings.radio.relay);
    byte(settings.radio.channels.length);
    for (std::size_t i = 0; i < settings.radio.channels.length; ++i)
      byte(settings.radio.channels.bytes[i]);
    byte(1);
  }
  if (version >= 3)
    byte(settings.discovery.beacon | settings.discovery.respond << 1),
        word(settings.discovery.interval);
  if (version >= 4)
    byte(settings.position.share), byte(settings.position.source), word(settings.position.latitude),
        word(settings.position.longitude);
  if (version >= 5)
    word(settings.screen.timeout), byte(settings.screen.wake);
  if (version >= 6)
    for (const auto id : settings.radio.channel_ids)
      word(id);
  if (version >= 8)
    byte(settings.led);
  word(p::crc32(out.data(), size));
  return size;
}

int main(int argc, char** argv) {
  if (argc != 2)
    return 2;
  const std::string scenario = argv[1];
  Store store;
  d::Configuration authority(store, text<64>("boot-A"));
  d::Snapshot snapshot{};
  if (scenario == "commit") {
    CHECK(authority.snapshot(snapshot) && snapshot.revision == 0 &&
          snapshot.settings.region == d::Region::Unset);
    store.observe = &authority;
    const auto result = authority.apply(command());
    CHECK(result.outcome == d::Outcome::Committed && result.revision == 1);
    CHECK(store.observed_old_state);  // Nothing is published before the storage callback returns.
    CHECK(authority.snapshot(snapshot) && snapshot.revision == 1);
    CHECK(authority.query(command().id).outcome == d::Outcome::Committed);
  } else if (scenario == "retry") {
    CHECK(authority.apply(command()).outcome == d::Outcome::Committed);
    CHECK(authority.apply(command()).outcome == d::Outcome::Committed && store.writes == 1);
    CHECK(authority.apply(command(1, 0, "different")).outcome == d::Outcome::Rejected);
    CHECK(store.writes == 1);
  } else if (scenario == "conflict") {
    CHECK(authority.apply(command()).outcome == d::Outcome::Committed);
    CHECK(authority.apply(command(1, 0, "other", "agent-B")).outcome == d::Outcome::Conflict);
    CHECK(store.writes == 1);
    CHECK(authority.apply(command(1, 0, "other", "agent-B")).outcome == d::Outcome::Conflict);
  } else if (scenario == "failure") {
    store.definite_failure = true;
    CHECK(authority.apply(command()).outcome == d::Outcome::Rejected);
    CHECK(authority.snapshot(snapshot) && snapshot.revision == 0);
    store.definite_failure = false;
    CHECK(authority.apply(command()).outcome == d::Outcome::Rejected && store.writes == 1);
    CHECK(authority.apply(command(2)).outcome == d::Outcome::Committed && store.writes == 2);
  } else if (scenario == "uncertain-old" || scenario == "uncertain-new") {
    store.uncertain_writes_next = true;
    store.copy_uncertain = scenario == "uncertain-new";
    CHECK(authority.apply(command()).outcome == d::Outcome::Unknown);
    CHECK(!authority.healthy() && !authority.snapshot(snapshot));
    CHECK(!authority.admit(text<64>("new-owner")));
    CHECK(authority.apply(command(2)).outcome == d::Outcome::Unknown && store.writes == 1);
    CHECK(authority.query(command().id).outcome == d::Outcome::Unknown);
    store.uncertain_writes_next = false;
    d::Configuration rebooted(store, text<64>("boot-B"));
    CHECK(rebooted.snapshot(snapshot));
    CHECK(snapshot.revision == (store.copy_uncertain ? 1U : 0U));
    CHECK(rebooted.query(command().id).outcome == d::Outcome::Unknown);
    CHECK(rebooted.apply(command()).outcome == d::Outcome::Rejected && store.writes == 1);
  } else if (scenario == "reboot") {
    CHECK(authority.apply(command()).outcome == d::Outcome::Committed);
    d::Configuration rebooted(store, text<64>("boot-B"));
    CHECK(rebooted.snapshot(snapshot) && snapshot.revision == 1);
    CHECK(rebooted.query(command().id).outcome == d::Outcome::Unknown);
    CHECK(rebooted.apply(command()).outcome == d::Outcome::Rejected);
    auto next = command(2, 1);
    next.boot = text<64>("boot-B");
    CHECK(rebooted.apply(next).outcome == d::Outcome::Committed);
  } else if (scenario == "eviction") {
    for (std::uint32_t i = 1; i <= 100; ++i)
      CHECK(authority.apply(command(i, i - 1)).outcome == d::Outcome::Committed);
    CHECK(authority.query(command().id).outcome == d::Outcome::Unknown);
    CHECK(authority.apply(command(1, 100)).outcome == d::Outcome::Unknown && store.writes == 100);
    CHECK(authority.query(command(100).id).outcome == d::Outcome::Committed);
  } else if (scenario == "owners") {
    for (unsigned i = 0; i < d::Configuration::kOwnerCapacity; ++i)
      CHECK(authority.admit(text<64>("owner-" + std::to_string(i))));
    CHECK(authority.admit(text<64>("owner-0")));
    CHECK(!authority.admit(text<64>("new-owner")));
    CHECK(authority.apply(command()).outcome == d::Outcome::Rejected && store.writes == 0);
    CHECK(authority.apply(command(1, 0, "old-owner", "owner-0")).outcome == d::Outcome::Committed);
  } else if (scenario == "corruption") {
    CHECK(authority.apply(command()).outcome == d::Outcome::Committed);
    const Store good = store;
    for (std::size_t i = 0; i < good.size; ++i) {
      store = good;
      store.data[i] ^= 1;
      d::Configuration broken(store, text<64>("boot-B"));
      CHECK(!broken.healthy() && !broken.snapshot(snapshot));
      CHECK(broken.apply(command()).outcome ==
            d::Outcome::Rejected);  // Old boot is still rejected.
      CHECK(store.writes == 1);     // Loading corruption never erases/overwrites it.
    }
    store = good;
    store.failed_read = true;
    d::Configuration unavailable(store, text<64>("boot-B"));
    CHECK(!unavailable.healthy());
  } else if (scenario == "record") {
    d::Snapshot original{};
    original.revision = 0xffffffff;
    original.settings.region = d::Region::Us;
    original.settings.label = text<64>(std::string(64, 'x'));
    std::array<std::uint8_t, d::kMaxRecord> encoded{};
    std::size_t size = 0;
    CHECK(d::encode_record(original, encoded.data(), encoded.size(), size) && size == 148);
    for (std::size_t length = 0; length < size; ++length)
      CHECK(!d::decode_record(encoded.data(), length, snapshot));
    CHECK(d::decode_record(encoded.data(), size, snapshot) && snapshot.revision == 0xffffffff);
    store.data = encoded;
    store.size = size;
    d::Configuration exhausted(store, text<64>("boot-A"));
    CHECK(exhausted.apply(command(1, 0xffffffff)).outcome == d::Outcome::Rejected &&
          store.writes == 0);
    original.settings.label = text<64>("bad\nlabel");
    CHECK(!d::encode_record(original, encoded.data(), encoded.size(), size) && size == 0);
  } else if (scenario == "radio") {
    CHECK(authority.apply(command()).outcome == d::Outcome::Committed);
    auto radio = command(2, 1);
    radio.has_radio = true;
    radio.settings.radio.mode = d::RadioMode::Receive;
    radio.settings.radio.level = reaper::mesh::TxLevel::Medium;
    radio.settings.radio.relay = true;
    radio.settings.radio.channels = text<71>("Public|Camp|Team|||||");
    radio.settings.radio.channel_ids = {0, 1, 2};
    CHECK(authority.apply(radio).outcome == d::Outcome::Committed && store.data[2] == 11);
    CHECK(authority.apply(radio).outcome == d::Outcome::Committed && store.writes == 2);
    d::Configuration restarted(store, text<64>("boot-B"));
    CHECK(restarted.snapshot(snapshot) &&
          snapshot.settings.radio.level == reaper::mesh::TxLevel::Medium &&
          !snapshot.settings.radio.boost && snapshot.settings.radio.relay);
    CHECK(authority.apply(command(3, 2, "legacy-label")).outcome == d::Outcome::Committed);
    CHECK(authority.snapshot(snapshot) && snapshot.settings.radio.mode == d::RadioMode::Receive);
    auto disable = command(4, 3);
    disable.settings.region = d::Region::Unset;
    CHECK(authority.apply(disable).outcome == d::Outcome::Committed);
    CHECK(authority.snapshot(snapshot) && snapshot.settings.radio.mode == d::RadioMode::Off &&
          snapshot.settings.radio.level == reaper::mesh::TxLevel::Medium);
    auto invalid = command(5, 4);
    invalid.has_radio = true;
    invalid.settings.radio.level = static_cast<reaper::mesh::TxLevel>(3);
    CHECK(authority.apply(invalid).outcome == d::Outcome::Rejected);
    // Maximal extended record is bounded and rejects every incomplete prefix.
    snapshot.settings.region = d::Region::Us;
    snapshot.settings.label = text<64>(std::string(64, 'x'));
    snapshot.settings.radio.channels =
        text<71>("Public|Channel1|Channel2|Channel3|Channel4|Channel5|Channel6|Channel7");
    snapshot.settings.radio.channel_ids = {0, 0x100, 0x200, 0x300, 0x400, 0x500, 0x600, 0xfffffffe};
    std::array<std::uint8_t, d::kMaxRecord> encoded{};
    std::size_t size = 0;
    CHECK(d::encode_record(snapshot, encoded.data(), encoded.size(), size) &&
          size == d::kMaxRecord && encoded[2] == 11);
    for (std::size_t n = 0; n < size; ++n) {
      d::Snapshot out{};
      CHECK(!d::decode_record(encoded.data(), n, out));
    }
  } else if (scenario == "levels") {
    namespace mesh = reaper::mesh;
    // New boards start on High and Long range, without boost.
    CHECK(d::RadioSettings{}.level == mesh::TxLevel::High && !d::RadioSettings{}.boost &&
          d::RadioSettings{}.profile == mesh::kLongProfile);
    d::Snapshot sample{}, loaded{};
    sample.settings.region = d::Region::Us;
    sample.settings.label = text<64>("tx");
    sample.settings.radio.relay = true;
    std::array<std::uint8_t, d::kMaxRecord> encoded{};
    std::size_t size = 0;
    for (const auto level : {mesh::TxLevel::Low, mesh::TxLevel::Medium, mesh::TxLevel::High})
      for (const bool boost : {false, true})
        for (const auto profile : {mesh::kFastProfile, mesh::kLongProfile}) {
          sample.settings.radio.level = level;
          sample.settings.radio.boost = boost;
          sample.settings.radio.profile = profile;
          CHECK(d::encode_record(sample, encoded.data(), encoded.size(), size) && encoded[2] == 11);
          CHECK(d::decode_record(encoded.data(), size, loaded) &&
                loaded.settings.radio.level == level && loaded.settings.radio.boost == boost &&
                loaded.settings.radio.profile == profile);
        }
    // Refuses a level or preset that does not exist, even with a valid checksum.
    const auto resealed = [&](std::size_t at, std::uint8_t value) {
      auto copy = encoded;
      copy[at] = value;
      const auto crc = p::crc32(copy.data(), size - 4);
      for (unsigned i = 0; i < 4; ++i)
        copy[size - 4 + i] = static_cast<std::uint8_t>(crc >> (8 * i));
      return d::decode_record(copy.data(), size, loaded);
    };
    const std::size_t power = 9 + 2 + 1, preset = 9 + 2 + 4 + sample.settings.radio.channels.length;
    CHECK(encoded[preset] == mesh::kLongProfile && resealed(preset, mesh::kFastProfile));
    CHECK(!resealed(power, 3) && !resealed(power, 0x83));
    CHECK(!resealed(preset, 0) && !resealed(preset, 3));
    sample.settings.radio.profile = 3;
    CHECK(!d::encode_record(sample, encoded.data(), encoded.size(), size));
    // A level or boost value outside the range fails the configure message.
    auto invalid = command();
    invalid.has_radio = true;
    invalid.settings.radio.level = static_cast<mesh::TxLevel>(3);
    CHECK(authority.apply(invalid).outcome == d::Outcome::Rejected);
  } else if (scenario == "upgrade") {
    namespace mesh = reaper::mesh;
    // A board from any earlier version moves to Long range and keeps everything else (D66).
    d::Settings before{};
    before.region = d::Region::Us;
    before.label = text<64>("Base");
    before.radio.mode = d::RadioMode::Mesh;
    before.radio.relay = true;
    before.radio.channels = text<71>("Public|Camp||||||");
    before.discovery = {true, true, 120};
    before.position = {true, 1, 900000000, 1800000000};
    before.screen = {60, true};
    before.led = true;
    for (unsigned version = 1; version <= 8; ++version) {
      before.radio.channel_ids = {0, version >= 6 ? 0x9c41e2a7u : 1u};
      const std::uint8_t power = version >= 7 ? 0x82 : 10;  // High with Boost, or an old dBm value.
      Store old{};
      old.size = earlier_record(version, before, power, old.data);
      const auto bytes = old.data;
      d::Configuration upgraded(old, text<64>("boot-A"));
      CHECK(upgraded.snapshot(snapshot) && snapshot.revision == 7);
      const auto& now = snapshot.settings;
      CHECK(now.radio.profile == mesh::kLongProfile && now.region == d::Region::Us &&
            now.label.length == 4);
      CHECK(now.radio.level == (version >= 7 ? mesh::TxLevel::High : mesh::TxLevel::Medium) &&
            now.radio.boost == (version >= 7));
      CHECK(now.radio.mode == (version >= 2 ? d::RadioMode::Mesh : d::RadioMode::Off) &&
            now.radio.relay == (version >= 2));
      CHECK(now.radio.channel_ids[1] == (version >= 2 ? before.radio.channel_ids[1] : 0u));
      CHECK(now.discovery.interval == (version >= 3 ? 120u : 300u) &&
            now.position.share == (version >= 4) && now.screen.wake == (version >= 5) &&
            now.led == (version >= 8));
      // Loading writes nothing, so a power cut cannot interrupt the change.
      CHECK(old.writes == 0 && old.data == bytes);
      // A label change keeps it on Long range. Choosing Fast afterwards is remembered.
      CHECK(upgraded.apply(command(1, 7)).outcome == d::Outcome::Committed && old.data[2] == 11);
      auto fast = command(2, 8);
      fast.has_radio = true;
      fast.settings.radio = now.radio;
      fast.settings.radio.profile = mesh::kFastProfile;
      CHECK(upgraded.apply(fast).outcome == d::Outcome::Committed);
      d::Configuration restarted(old, text<64>("boot-B"));
      CHECK(restarted.snapshot(snapshot) && snapshot.settings.radio.profile == mesh::kFastProfile);
    }
  } else if (scenario == "validation") {
    CHECK(!authority.admit(text<64>("bad:owner")));
    auto bad = command();
    bad.id = text<75>("agent-A:01");
    CHECK(authority.apply(bad).outcome == d::Outcome::Rejected);
    bad = command();
    bad.settings.label = text<64>("bad\nlabel");
    CHECK(authority.apply(bad).outcome == d::Outcome::Rejected);
    bad = command();
    bad.settings.label.length = 65;
    CHECK(authority.apply(bad).outcome == d::Outcome::Rejected && store.writes == 0);
    CHECK(authority.apply(command()).outcome == d::Outcome::Committed);
  } else if (scenario == "wire") {
    p::Message message{};
    message.type = p::MessageType::Configure;
    const auto set = [](p::FieldValue& field, const std::string& value) {
      field.present = true;
      field.length = value.size();
      std::memcpy(field.text.data(), value.data(), value.size());
    };
    set(message.fields[p::kConfigureLink], "link-A");
    set(message.fields[p::kConfigureBoot], "boot-A");
    set(message.fields[p::kConfigureId], "agent-A:1");
    set(message.fields[p::kConfigureRegion], "US");
    set(message.fields[p::kConfigureLabel], "from framed USB");
    message.fields[p::kConfigureExpectedRevision].present = true;
    std::array<std::uint8_t, p::kMaxEncoded + 1> frame{};
    std::size_t size = 0;
    CHECK(p::encode_frame(message, frame.data(), frame.size(), size));
    p::Message decoded{};
    CHECK(p::decode_frame(frame.data(), size - 1, decoded));
    d::Command parsed{};
    CHECK(d::decode_command(decoded, parsed));
    CHECK(authority.apply(parsed).outcome == d::Outcome::Committed);
    CHECK(authority.snapshot(snapshot) && snapshot.settings.label.length == 15);
    decoded.fields[p::kConfigureId].length = 76;
    CHECK(!d::decode_command(decoded, parsed));
    CHECK(authority.apply(parsed).outcome == d::Outcome::Committed && store.writes == 1);
  } else if (scenario == "position") {
    auto change = command();
    change.has_position = true;
    change.settings.position = {true, 1, 0, 3600000000U};
    CHECK(authority.apply(change).outcome == d::Outcome::Committed && store.data[2] == 11);
    CHECK(authority.apply(change).outcome == d::Outcome::Committed && store.writes == 1);
    auto reuse = change;
    reuse.settings.position.share = false;
    CHECK(authority.apply(reuse).outcome == d::Outcome::Rejected);
    d::Configuration rebooted(store, text<64>("boot-B"));
    CHECK(rebooted.snapshot(snapshot) &&
          d::same_position(snapshot.settings.position, change.settings.position));
    CHECK(authority.apply(command(2, 1, "legacy")).outcome == d::Outcome::Committed);
    CHECK(authority.snapshot(snapshot) &&
          d::same_position(snapshot.settings.position, change.settings.position));
    auto invalid = command(3, 2);
    invalid.has_position = true;
    invalid.settings.position.latitude = 1800000001;
    CHECK(authority.apply(invalid).outcome == d::Outcome::Rejected);
    invalid.settings.position.latitude = 0;
    invalid.settings.position.source = 2;
    CHECK(authority.apply(invalid).outcome == d::Outcome::Rejected);
    auto failed = command(3, 2);
    failed.has_position = true;
    store.definite_failure = true;
    CHECK(authority.apply(failed).outcome == d::Outcome::Rejected);
    CHECK(authority.snapshot(snapshot) && snapshot.settings.position.share);
    store.definite_failure = false;
    auto disable = command(4, 2);
    disable.has_position = true;
    CHECK(authority.apply(disable).outcome == d::Outcome::Committed && store.data[2] == 11);
    CHECK(authority.snapshot(snapshot) && !snapshot.settings.position.share);
    change = command(5, 3);
    change.has_position = true;
    change.settings.position = {true, 1, 900000000, 1800000000};
    store.uncertain_writes_next = store.copy_uncertain = true;
    CHECK(authority.apply(change).outcome == d::Outcome::Unknown && !authority.snapshot(snapshot));
    d::Configuration recovered(store, text<64>("boot-C"));
    CHECK(recovered.snapshot(snapshot) && snapshot.revision == 4 &&
          snapshot.settings.position.share);
    CHECK(recovered.query(change.id).outcome == d::Outcome::Unknown);
    for (std::size_t n = 0; n < store.size; ++n)
      CHECK(!d::decode_record(store.data.data(), n, snapshot));
  } else if (scenario == "discovery") {
    auto change = command();
    change.has_discovery = true;
    change.settings.discovery = {true, true, 60};
    CHECK(authority.apply(change).outcome == d::Outcome::Committed && store.data[2] == 11);
    d::Configuration reloaded(store, text<64>("boot-A"));
    CHECK(reloaded.snapshot(snapshot) && snapshot.settings.discovery.beacon &&
          snapshot.settings.discovery.respond);
    CHECK(authority.apply(command(2, 1, "legacy")).outcome == d::Outcome::Committed);
    CHECK(authority.snapshot(snapshot) && snapshot.settings.discovery.interval == 60 &&
          snapshot.settings.discovery.respond);
    auto bad = command(3, 2);
    bad.has_discovery = true;
    bad.settings.discovery.interval = 59;
    CHECK(authority.apply(bad).outcome == d::Outcome::Rejected);
  } else if (scenario == "channels") {
    // Settings stored before channel IDs: slot k keeps ID k, so upgraded boards still match.
    auto legacy = command();
    legacy.has_radio = true;
    legacy.settings.radio.channels = text<71>("Public|Camp||Team||||");
    legacy.settings.radio.channel_ids = {0, 1, 0, 3};
    CHECK(authority.apply(legacy).outcome == d::Outcome::Committed && store.data[2] == 11);
    d::Configuration upgraded(store, text<64>("boot-B"));
    CHECK(upgraded.snapshot(snapshot) && snapshot.settings.radio.channel_ids[1] == 1 &&
          !snapshot.settings.radio.channel_ids[2] && snapshot.settings.radio.channel_ids[3] == 3);
    // A joined channel keeps its own ID in any free slot; as given.
    auto joined = command(2, 1);
    joined.has_radio = true;
    joined.settings.radio.channels = text<71>("Public|Camp|Ridge|Team||||");
    joined.settings.radio.channel_ids = {0, 1, 0x9c41e2a7, 3};
    CHECK(authority.apply(joined).outcome == d::Outcome::Committed && store.data[2] == 11);
    d::Configuration rebooted(store, text<64>("boot-C"));
    CHECK(rebooted.snapshot(snapshot) && snapshot.settings.radio.channel_ids[2] == 0x9c41e2a7);
    const auto members = d::channel_set(snapshot.settings.radio);
    CHECK(members.count == 4 && members.contains(0) && members.contains(1) &&
          members.contains(0x9c41e2a7) && members.contains(3) && !members.contains(2));
    for (std::size_t n = 0; n < store.size; ++n)
      CHECK(!d::decode_record(store.data.data(), n, snapshot));
    // Inconsistent tables are rejected without writing.
    const auto writes = store.writes;
    std::uint32_t sequence = 3;
    const auto rejected = [&](const char* names, std::array<std::uint32_t, 8> ids) {
      auto bad = command(sequence++, 2);
      bad.has_radio = true;
      bad.settings.radio.channels = text<71>(names);
      bad.settings.radio.channel_ids = ids;
      return authority.apply(bad).outcome == d::Outcome::Rejected;
    };
    CHECK(rejected("Public|Camp|Ridge|Team||||", {0, 1, 1, 3}));  // duplicate ID
    CHECK(rejected("Public|Camp|Ridge|Team||||", {0, 1, 0, 3}));  // named without ID
    CHECK(rejected("Public|Camp||Team||||", {0, 1, 5, 3}));       // empty slot with ID
    CHECK(rejected("Public|Camp||||||", {7, 1}));                 // Public is always 0
    CHECK(rejected("Public|Camp||||||", {0, 0xffffffff}));        // reserved
    CHECK(store.writes == writes);
    // Over USB the IDs travel as one field and are required with the other radio fields.
    p::Message message{};
    message.type = p::MessageType::Configure;
    const auto put = [&](std::size_t index, const std::string& value) {
      message.fields[index].present = true;
      message.fields[index].length = value.size();
      std::memcpy(message.fields[index].text.data(), value.data(), value.size());
    };
    put(p::kConfigureLink, "link-A");
    put(p::kConfigureBoot, "boot-A");
    put(p::kConfigureId, "agent-A:9");
    put(p::kConfigureRegion, "US");
    put(p::kConfigureLabel, "ids");
    message.fields[p::kConfigureExpectedRevision].present = true;
    put(p::kConfigureRadioMode, "off");
    message.fields[p::kConfigureTxLevel].present = true;
    message.fields[p::kConfigureTxBoost].present = true;
    message.fields[p::kConfigureRelay].present = true;
    put(p::kConfigureChannels, "Public|Ridge||||||");
    put(p::kConfigurePreset, "US915_LAB1");
    d::Command parsed{};
    CHECK(!d::decode_command(message, parsed));
    const std::string ids =
        "00000000|9c41e2a7|00000000|00000000|00000000|00000000|00000000|00000000";
    put(p::kConfigureChannelIds, ids);
    CHECK(d::decode_command(message, parsed) && parsed.settings.radio.channel_ids[1] == 0x9c41e2a7);
    CHECK(parsed.settings.radio.profile == reaper::mesh::kFastProfile);
    put(p::kConfigurePreset, "US915_LONG1");
    CHECK(d::decode_command(message, parsed) &&
          parsed.settings.radio.profile == reaper::mesh::kLongProfile);
    put(p::kConfigurePreset, "US915_LONG2");
    CHECK(!d::decode_command(message, parsed));
    put(p::kConfigurePreset, "US915_LONG1");
    p::FieldValue formatted{};
    d::format_channel_ids(formatted, parsed.settings.radio);
    CHECK(std::string(reinterpret_cast<const char*>(formatted.text.data()), formatted.length) ==
          ids);
    put(p::kConfigureChannelIds,
        "00000000|9C41E2A7|00000000|00000000|00000000|00000000|00000000|00000000");
    CHECK(!d::decode_command(message, parsed));
  } else if (scenario == "screen") {
    CHECK(authority.apply(command()).outcome == d::Outcome::Committed && store.data[2] == 11);
    auto change = command(2, 1);
    change.has_screen = true;
    change.settings.screen = {60, true};
    CHECK(authority.apply(change).outcome == d::Outcome::Committed && store.data[2] == 11);
    d::Configuration rebooted(store, text<64>("boot-B"));
    CHECK(rebooted.snapshot(snapshot) && snapshot.settings.screen.timeout == 60 &&
          snapshot.settings.screen.wake &&
          d::same_position(snapshot.settings.position, d::PositionSettings{}));
    // A write without screen fields preserves them; so do position and discovery writes.
    CHECK(authority.apply(command(3, 2, "legacy")).outcome == d::Outcome::Committed);
    auto other = command(4, 3);
    other.has_position = other.has_discovery = true;
    other.settings.position = {true, 1, 900000000, 1800000000};
    other.settings.discovery = {true, false, 120};
    CHECK(authority.apply(other).outcome == d::Outcome::Committed && store.data[2] == 11);
    d::Configuration reloaded(store, text<64>("boot-C"));
    CHECK(reloaded.snapshot(snapshot) && snapshot.settings.screen.timeout == 60 &&
          snapshot.settings.screen.wake && snapshot.settings.position.share &&
          snapshot.settings.discovery.beacon && snapshot.settings.discovery.interval == 120);
    for (std::size_t n = 0; n < store.size; ++n)
      CHECK(!d::decode_record(store.data.data(), n, snapshot));
    // Only 0 (always on) and 10-3600 seconds are accepted.
    for (std::uint32_t timeout : {1u, 9u, 3601u}) {
      auto bad = command(5, 4);
      bad.has_screen = true;
      bad.settings.screen.timeout = timeout;
      CHECK(authority.apply(bad).outcome == d::Outcome::Rejected);
    }
    auto never = command(5, 4);
    never.has_screen = true;
    never.settings.screen = {0, false};
    CHECK(authority.apply(never).outcome == d::Outcome::Committed);
    auto reset = command(6, 5);
    reset.has_screen = true;
    reset.settings.screen = {30, false};
    CHECK(authority.apply(reset).outcome == d::Outcome::Committed && store.data[2] == 11);
    // An invalid stored wake flag fails closed.
    change = command(7, 6);
    change.has_screen = true;
    change.settings.screen = {300, true};
    CHECK(authority.apply(change).outcome == d::Outcome::Committed && store.data[2] == 11);
    auto corrupt = store;
    corrupt.data[corrupt.size - 38] = 2;
    const auto crc = p::crc32(corrupt.data.data(), corrupt.size - 4);
    for (unsigned i = 0; i < 4; ++i)
      corrupt.data[corrupt.size - 4 + i] = static_cast<std::uint8_t>(crc >> (8 * i));
    CHECK(!d::decode_record(corrupt.data.data(), corrupt.size, snapshot));
    // Framed commands carry both screen fields or neither.
    p::Message message{};
    message.type = p::MessageType::Configure;
    const auto set = [](p::FieldValue& field, const std::string& value) {
      field.present = true;
      field.length = value.size();
      std::memcpy(field.text.data(), value.data(), value.size());
    };
    set(message.fields[p::kConfigureLink], "link-A");
    set(message.fields[p::kConfigureBoot], "boot-A");
    set(message.fields[p::kConfigureId], "agent-A:8");
    set(message.fields[p::kConfigureRegion], "US");
    set(message.fields[p::kConfigureLabel], "screen");
    message.fields[p::kConfigureExpectedRevision] = {true, 7};
    message.fields[p::kConfigureScreenTimeout] = {true, 10};
    d::Command parsed{};
    CHECK(!d::decode_command(message, parsed));
    message.fields[p::kConfigureScreenWake] = {true, 2};
    CHECK(!d::decode_command(message, parsed));
    message.fields[p::kConfigureScreenWake] = {true, 1};
    CHECK(d::decode_command(message, parsed) && parsed.has_screen &&
          parsed.settings.screen.timeout == 10 && parsed.settings.screen.wake);
    CHECK(authority.apply(parsed).outcome == d::Outcome::Committed);
  } else if (scenario == "led") {
    // The LED defaults off.
    CHECK(authority.snapshot(snapshot) && !snapshot.settings.led);
    CHECK(authority.apply(command()).outcome == d::Outcome::Committed && store.data[2] == 11);
    d::Configuration earlier(store, text<64>("boot-E"));
    CHECK(earlier.snapshot(snapshot) && !snapshot.settings.led);
    auto turn_on = command(2, 1);
    turn_on.has_led = true;
    turn_on.settings.led = true;
    CHECK(authority.apply(turn_on).outcome == d::Outcome::Committed && store.data[2] == 11);
    d::Configuration rebooted(store, text<64>("boot-B"));
    CHECK(rebooted.snapshot(snapshot) && snapshot.settings.led &&
          snapshot.settings.screen.timeout == 30 &&
          snapshot.settings.radio.level == reaper::mesh::TxLevel::High);
    for (std::size_t n = 0; n < store.size; ++n)
      CHECK(!d::decode_record(store.data.data(), n, snapshot));
    // A write without the LED field preserves it, and every other section survives beside it.
    auto other = command(3, 2, "other");
    other.has_screen = other.has_position = other.has_discovery = other.has_radio = true;
    other.settings.screen = {60, true};
    other.settings.position = {true, 1, 900000000, 1800000000};
    other.settings.discovery = {true, false, 120};
    other.settings.radio.level = reaper::mesh::TxLevel::High;
    other.settings.radio.channels = text<71>("Public|Camp||||||");
    other.settings.radio.channel_ids = {0, 0x9c41e2a7, 0, 0, 0, 0, 0, 0};
    CHECK(authority.apply(other).outcome == d::Outcome::Committed && store.data[2] == 11);
    d::Configuration reloaded(store, text<64>("boot-C"));
    CHECK(reloaded.snapshot(snapshot) && snapshot.settings.led &&
          snapshot.settings.screen.timeout == 60 && snapshot.settings.screen.wake &&
          snapshot.settings.position.share && snapshot.settings.discovery.interval == 120 &&
          snapshot.settings.radio.level == reaper::mesh::TxLevel::High &&
          snapshot.settings.radio.channel_ids[1] == 0x9c41e2a7);
    // An invalid stored flag fails closed.
    auto corrupt = store;
    corrupt.data[corrupt.size - 5] = 8;
    const auto crc = p::crc32(corrupt.data.data(), corrupt.size - 4);
    for (unsigned i = 0; i < 4; ++i)
      corrupt.data[corrupt.size - 4 + i] = static_cast<std::uint8_t>(crc >> (8 * i));
    CHECK(!d::decode_record(corrupt.data.data(), corrupt.size, snapshot));
    // Turning it back off is stored too.
    auto off = command(4, 3, "off");
    off.has_led = off.has_screen = off.has_position = off.has_discovery = off.has_radio = true;
    CHECK(authority.apply(off).outcome == d::Outcome::Committed && store.data[2] == 11);
    d::Configuration restored(store, text<64>("boot-D"));
    CHECK(restored.snapshot(snapshot) && !snapshot.settings.led);
    // A framed command accepts only 0 or 1, and a repeat must match the original request.
    p::Message message{};
    message.type = p::MessageType::Configure;
    const auto set = [](p::FieldValue& field, const std::string& value) {
      field.present = true;
      field.length = value.size();
      std::memcpy(field.text.data(), value.data(), value.size());
    };
    set(message.fields[p::kConfigureLink], "link-A");
    set(message.fields[p::kConfigureBoot], "boot-A");
    set(message.fields[p::kConfigureId], "agent-A:5");
    set(message.fields[p::kConfigureRegion], "US");
    set(message.fields[p::kConfigureLabel], "led");
    message.fields[p::kConfigureExpectedRevision] = {true, 4};
    message.fields[p::kConfigureLedEnabled] = {true, 2};
    d::Command parsed{};
    CHECK(!d::decode_command(message, parsed));
    message.fields[p::kConfigureLedEnabled] = {true, 1};
    CHECK(d::decode_command(message, parsed) && parsed.has_led && parsed.settings.led);
    CHECK(authority.apply(parsed).outcome == d::Outcome::Committed);
    auto repeat = parsed;
    repeat.has_led = false;
    CHECK(authority.apply(repeat).outcome == d::Outcome::Rejected);
    CHECK(authority.apply(parsed).outcome == d::Outcome::Committed);
  } else if (scenario == "repeater") {
    // One switch decides how the radio works, and turning it off brings its own settings back.
    CHECK(authority.snapshot(snapshot) && !snapshot.settings.repeater);
    auto own = command();
    own.has_radio = own.has_discovery = own.has_position = own.has_screen = true;
    own.has_other_networks = true;
    own.settings.radio.mode = d::RadioMode::Receive;
    own.settings.radio.level = reaper::mesh::TxLevel::Low;
    own.settings.radio.boost = true;
    own.settings.radio.profile = reaper::mesh::kFastProfile;
    own.settings.discovery = {true, false, 120};
    own.settings.position = {true, 1, 900000000, 1800000000};
    own.settings.screen = {60, true};
    own.settings.other_networks = true;
    CHECK(authority.apply(own).outcome == d::Outcome::Committed && authority.snapshot(snapshot));
    CHECK(d::effective(snapshot.settings).radio.mode == d::RadioMode::Receive);
    auto turn_on = command(2, 1, "Ridge");
    turn_on.has_repeater = turn_on.settings.repeater = true;
    CHECK(authority.apply(turn_on).outcome == d::Outcome::Committed);
    auto repeat = turn_on;
    repeat.has_repeater = false;
    CHECK(authority.apply(repeat).outcome == d::Outcome::Rejected);
    // It is still one after losing power.
    d::Configuration rebooted(store, text<64>("boot-B"));
    CHECK(rebooted.snapshot(snapshot) && snapshot.settings.repeater);
    CHECK(snapshot.settings.radio.level == reaper::mesh::TxLevel::Low &&
          snapshot.settings.discovery.beacon && snapshot.settings.position.share);
    const auto working = d::effective(snapshot.settings);
    CHECK(working.radio.mode == d::RadioMode::Mesh && working.radio.relay && !working.radio.boost &&
          working.radio.level == reaper::mesh::TxLevel::High &&
          working.radio.profile == reaper::mesh::kFastProfile);
    CHECK(!working.discovery.beacon && working.discovery.respond && !working.position.share &&
          !working.other_networks && !working.screen.wake && working.screen.timeout == 60);
    auto off = command(3, 2, "Ridge");
    off.has_repeater = true;
    CHECK(authority.apply(off).outcome == d::Outcome::Committed && authority.snapshot(snapshot));
    CHECK(!snapshot.settings.repeater &&
          d::effective(snapshot.settings).radio.mode == d::RadioMode::Receive &&
          d::effective(snapshot.settings).other_networks);
    // A region the radio can't use turns it off, like the radio itself.
    auto elsewhere = command(4, 3, "Ridge");
    elsewhere.has_repeater = elsewhere.settings.repeater = true;
    elsewhere.settings.region = d::Region::Unset;
    CHECK(authority.apply(elsewhere).outcome == d::Outcome::Committed &&
          authority.snapshot(snapshot) && !snapshot.settings.repeater);
  } else if (scenario == "networks") {
    // Other networks are off by default, and only a write that names the switch changes it.
    CHECK(authority.snapshot(snapshot) && !snapshot.settings.other_networks);
    auto turn_on = command();
    turn_on.has_other_networks = turn_on.has_led = true;
    turn_on.settings.other_networks = turn_on.settings.led = true;
    CHECK(authority.apply(turn_on).outcome == d::Outcome::Committed);
    auto repeat = turn_on;
    repeat.has_other_networks = false;
    CHECK(authority.apply(repeat).outcome == d::Outcome::Rejected);
    auto other = command(2, 1, "other");
    other.has_led = true;
    CHECK(authority.apply(other).outcome == d::Outcome::Committed);
    d::Configuration rebooted(store, text<64>("boot-B"));
    CHECK(rebooted.snapshot(snapshot) && snapshot.settings.other_networks &&
          !snapshot.settings.led);
    // Record 9 had no such switch: it loads as off, and the switch's bit is damage there.
    const auto as_version = [&](std::uint8_t version, std::uint8_t flags) {
      auto copy = store;
      copy.data[2] = version;
      copy.data[copy.size - 5] = flags;
      const auto crc = p::crc32(copy.data.data(), copy.size - 4);
      for (unsigned i = 0; i < 4; ++i)
        copy.data[copy.size - 4 + i] = static_cast<std::uint8_t>(crc >> (8 * i));
      return d::decode_record(copy.data.data(), copy.size, snapshot);
    };
    CHECK(as_version(9, 1) && snapshot.settings.led && !snapshot.settings.other_networks);
    CHECK(!as_version(9, 2) && as_version(10, 3) && !as_version(10, 4));
    // Record 11 added the repeater switch.
    CHECK(as_version(10, 3) && !snapshot.settings.repeater);
    CHECK(as_version(11, 4) && snapshot.settings.repeater && !as_version(11, 8) &&
          !as_version(12, 0));
    p::Message message{};
    message.type = p::MessageType::Configure;
    const auto set = [](p::FieldValue& field, const std::string& value) {
      field.present = true;
      field.length = value.size();
      std::memcpy(field.text.data(), value.data(), value.size());
    };
    set(message.fields[p::kConfigureLink], "link");
    set(message.fields[p::kConfigureBoot], "boot-A");
    set(message.fields[p::kConfigureId], "agent-A:3");
    set(message.fields[p::kConfigureRegion], "US");
    set(message.fields[p::kConfigureLabel], "x");
    message.fields[p::kConfigureExpectedRevision] = {true, 2};
    message.fields[p::kConfigureOtherNetworks] = {true, 2};
    d::Command parsed{};
    CHECK(!d::decode_command(message, parsed));
    message.fields[p::kConfigureOtherNetworks] = {true, 0};
    CHECK(d::decode_command(message, parsed) && parsed.has_other_networks &&
          !parsed.settings.other_networks);
  } else
    return 3;
  std::cout << "ok " << scenario << '\n';
}
