// Wireless firmware updates (D91): what an image must be to be accepted, who may send one, and that
// a broken transfer costs nothing.
#include "reaper/host_links.hpp"
#include "reaper/update.hpp"
#include "reaper/version.hpp"
#include <cstring>
#include <iostream>
#include <string>
#include <vector>

namespace p = reaper::protocol;
namespace d = reaper::device;
namespace c = reaper::crypto;
#define CHECK(value)                                              \
  do {                                                            \
    if (!(value)) {                                               \
      std::cerr << "line " << __LINE__ << ": " << #value << '\n'; \
      return 1;                                                   \
    }                                                             \
  } while (false)
namespace {
using Bytes = std::vector<std::uint8_t>;
struct Flash : d::UpdatePlatform {
  Bytes spare;
  std::uint32_t limit = 100000;
  bool open = false, accepted = false, restarted = false, switched = false, can_store = true;
  unsigned begins = 0, cancels = 0;
  std::uint32_t fail_at = 0xffffffff;
  std::uint32_t capacity() const override { return limit; }
  const char* begin(std::uint32_t size) override {
    spare.assign(size, 0xff);
    open = true;
    ++begins;
    return nullptr;
  }
  const char* write(std::uint32_t offset, const std::uint8_t* data, std::size_t size) override {
    if (offset >= fail_at)
      return "storage";
    std::memcpy(spare.data() + offset, data, size);
    return nullptr;
  }
  bool read(std::uint32_t offset, std::uint8_t* out, std::size_t size) override {
    std::memcpy(out, spare.data() + offset, size);
    return true;
  }
  const char* accept(std::uint32_t) override {
    accepted = true;
    return nullptr;
  }
  void cancel() override {
    open = false;
    ++cancels;
  }
  void restart() override { restarted = true; }
  bool allowed() const override { return switched; }
  bool allow(bool on) override {
    if (can_store)
      switched = on;
    return can_store;
  }
};
// An image of `size` bytes holding `marker` somewhere that crosses a read.
Bytes image(const std::string& marker, std::size_t size = 5000, std::size_t at = 250) {
  Bytes out(size);
  for (std::size_t i = 0; i < size; ++i)
    out[i] = static_cast<std::uint8_t>(i * 7 + (i >> 8));
  // The start of a marker that goes nowhere must not hide the real one.
  const std::string broken = "\x01reaper-fw:\x01reaper";
  std::memcpy(out.data() + 20, broken.data(), broken.size());
  std::memcpy(out.data() + at, marker.data(), marker.size());
  return out;
}
bool from_bytes(void* context, std::uint32_t offset, std::uint8_t* out, std::size_t size) {
  std::memcpy(out, static_cast<Bytes*>(context)->data() + offset, size);
  return true;
}
c::Key hash(Bytes& bytes) {
  c::Key out{};
  c::sha256(from_bytes, &bytes, static_cast<std::uint32_t>(bytes.size()), out);
  return out;
}
Bytes block(const Bytes& bytes, const c::Key& key, std::uint32_t offset) {
  Bytes out{d::Updater::kBulkFirmware};
  for (unsigned i = 0; i < 4; ++i)
    out.push_back(static_cast<std::uint8_t>(offset >> (8 * i)));
  out.insert(out.end(), key.begin(), key.begin() + 4);
  const auto end = std::min<std::size_t>(bytes.size(), offset + d::Updater::kBlockBytes);
  out.insert(out.end(), bytes.begin() + offset, bytes.begin() + static_cast<std::ptrdiff_t>(end));
  return out;
}
const char* send(d::Updater& updater, const Bytes& bytes, const c::Key& key, std::uint32_t from,
                 std::uint32_t to, std::uint64_t now) {
  for (auto at = from; at < to; at += d::Updater::kBlockBytes) {
    const auto piece = block(bytes, key, at);
    if (const char* reason = updater.block(piece.data(), piece.size(), now))
      return reason;
  }
  return nullptr;
}
bool is(const char* reason, const char* expected) {
  return reason && !std::strcmp(reason, expected);
}
std::string marker(const std::string& board, const std::string& version) {
  return "\x01reaper-fw:" + board + ":heltec-reaper-mesh-v" + version + "\x02";
}

int whole() {
  // SHA-256 of "abc", so the host's digest is a real one.
  Bytes abc{'a', 'b', 'c'};
  const auto known = hash(abc);
  CHECK(known[0] == 0xba && known[1] == 0x78 && known[31] == 0xad);
  Flash flash;
  d::Updater updater(flash);
  auto bytes = image(d::firmware_marker());
  const auto key = hash(bytes);
  CHECK(updater.state() == d::Updater::State::Idle && is(updater.finish(0), "not-started"));
  CHECK(!updater.begin(5000, key, true, 10) && flash.open);
  CHECK(!send(updater, bytes, key, 0, 4096, 20) && updater.received() == 4096);
  CHECK(is(updater.finish(25), "incomplete") && updater.state() == d::Updater::State::Receiving);
  CHECK(!send(updater, bytes, key, 4096, 5000, 30) && updater.received() == 5000);
  CHECK(flash.spare == bytes && !flash.accepted);
  CHECK(!updater.finish(40) && flash.accepted);
  CHECK(updater.state() == d::Updater::State::Restarting);
  CHECK(!updater.due(41) && updater.due(40 + d::Updater::kRestartMs));
  // Nothing can undo it once the new firmware is chosen, and asking twice is harmless.
  updater.cancel();
  CHECK(!updater.finish(50) && is(updater.begin(5000, key, true, 50), "busy"));
  CHECK(updater.state() == d::Updater::State::Restarting && !flash.cancels);
  updater.restart();
  CHECK(flash.restarted);
  return 0;
}
int resume() {
  Flash flash;
  d::Updater updater(flash);
  auto bytes = image(d::firmware_marker());
  const auto key = hash(bytes);
  updater.approve(0);
  CHECK(!updater.begin(5000, key, false, 10) && !send(updater, bytes, key, 0, 2048, 20));
  // A repeated block and one from further on change nothing.
  CHECK(!send(updater, bytes, key, 0, 1024, 30) && updater.received() == 2048);
  CHECK(!send(updater, bytes, key, 4096, 5000, 30) && updater.received() == 2048);
  // The link dropped. Minutes later the same image carries on without another press.
  const auto later = d::Updater::kApprovalMs + 60000;
  CHECK(!updater.approved_seconds(later));
  CHECK(!updater.begin(5000, key, false, later) && flash.begins == 1);
  CHECK(updater.received() == 2048);
  CHECK(!send(updater, bytes, key, 2048, 5000, later) && !updater.finish(later));
  CHECK(flash.accepted);
  return 0;
}
int permission() {
  Flash flash;
  d::Updater updater(flash);
  auto bytes = image(d::firmware_marker());
  const auto key = hash(bytes);
  CHECK(is(updater.begin(5000, key, false, 10), "needs-button") && !flash.begins);
  CHECK(is(updater.allow(true, false, 10), "needs-button") && !flash.switched);
  updater.approve(1000);
  CHECK(updater.approved_seconds(1000) == 120 && updater.approved_seconds(1001) == 120);
  CHECK(updater.approved_seconds(1000 + d::Updater::kApprovalMs - 1) == 1);
  CHECK(is(updater.begin(5000, key, false, 1000 + d::Updater::kApprovalMs), "needs-button"));
  CHECK(!updater.begin(5000, key, false, 2000));
  updater.cancel();
  // The switch replaces the press. Turning it off needs nothing.
  CHECK(!updater.allow(true, true, 500000) && flash.switched);
  CHECK(!updater.begin(5000, key, false, 500000));
  updater.cancel();
  CHECK(!updater.allow(false, false, 500000) && !flash.switched);
  CHECK(is(updater.begin(5000, key, false, 500000), "needs-button"));
  // A cable is enough.
  CHECK(!updater.begin(5000, key, true, 500000));
  flash.can_store = false;
  CHECK(is(updater.allow(true, true, 500000), "storage"));
  return 0;
}
const char* offer(Flash& flash, d::Updater& updater, Bytes bytes) {
  flash.accepted = false;
  const auto key = hash(bytes);
  const auto size = static_cast<std::uint32_t>(bytes.size());
  if (const char* reason = updater.begin(size, key, true, 10))
    return reason;
  if (const char* reason = send(updater, bytes, key, 0, size, 20))
    return reason;
  return updater.finish(30);
}
int refuse() {
  Flash flash;
  {
    d::Updater updater(flash);
    CHECK(is(offer(flash, updater, image(marker("tbeam-v12", "9.0.0"))), "wrong-board"));
    CHECK(updater.state() == d::Updater::State::Failed && !flash.accepted);
    // A board whose name only starts the same is another board.
    CHECK(is(offer(flash, updater, image(marker("heltec-v", "9.0.0"))), "wrong-board"));
    CHECK(is(offer(flash, updater, image(marker("heltec-v32", "9.0.0"))), "wrong-board"));
    CHECK(is(offer(flash, updater, image(marker("heltec-v3", "0.18.9"))), "older-firmware"));
    CHECK(is(offer(flash, updater, image("no marker here")), "not-firmware"));
    CHECK(is(offer(flash, updater, image("\x01reaper-fw:heltec-v3:nothing\x02")), "not-firmware"));
    CHECK(is(offer(flash, updater, image(marker("heltec-v3", "9.0.0"), 100001)), "too-large"));
    CHECK(!flash.accepted);
    // A block that is not the promised image, or is cut short.
    auto bytes = image(d::firmware_marker());
    auto key = hash(bytes);
    CHECK(!updater.begin(5000, key, true, 10));
    auto piece = block(bytes, key, 0);
    piece[5] ^= 1;
    CHECK(is(updater.block(piece.data(), piece.size(), 20), "damaged"));
    piece[5] ^= 1;
    CHECK(is(updater.block(piece.data(), piece.size() - 1, 20), "damaged"));
    CHECK(is(updater.block(piece.data(), 9, 20), "damaged") && !updater.received());
    // One wrong byte in the middle is found at the end.
    CHECK(!send(updater, bytes, key, 0, 5000, 20));
    flash.spare[3000] ^= 1;
    CHECK(is(updater.finish(30), "damaged") && !flash.accepted);
    // A write that fails ends the transfer, and the board goes on as it was.
    flash.fail_at = 2048;
    CHECK(is(offer(flash, updater, bytes), "storage"));
    CHECK(updater.state() == d::Updater::State::Failed && !flash.open && !flash.accepted);
    flash.fail_at = 0xffffffff;
    CHECK(!offer(flash, updater, bytes) && flash.accepted);
  }
  {
    // Newer than any release before 1.0, so a version bump doesn't make this an older one.
    d::Updater updater(flash);
    CHECK(!offer(flash, updater, image(marker("heltec-v3", "0.99.1"))) && flash.accepted);
  }
  {
    d::Updater updater(flash);
    CHECK(!offer(flash, updater, image(marker("heltec-v3", "1.0.0"))) && flash.accepted);
  }
  return 0;
}
int idle() {
  Flash flash;
  d::Updater updater(flash);
  auto bytes = image(d::firmware_marker());
  const auto key = hash(bytes);
  CHECK(!updater.begin(5000, key, true, 0) && !send(updater, bytes, key, 0, 1024, 100));
  updater.tick(100 + d::Updater::kIdleMs - 1);
  CHECK(updater.state() == d::Updater::State::Receiving);
  updater.tick(100 + d::Updater::kIdleMs);
  CHECK(updater.state() == d::Updater::State::Idle && !flash.open && !updater.received());
  return 0;
}

struct Store : d::Storage {
  Bytes bytes;
  d::ReadStatus read(std::uint8_t* out, std::size_t capacity, std::size_t& size) noexcept override {
    size = bytes.size();
    if (!size)
      return d::ReadStatus::Missing;
    if (size > capacity)
      return d::ReadStatus::Failed;
    std::memcpy(out, bytes.data(), size);
    return d::ReadStatus::Loaded;
  }
  d::CommitStatus commit(const std::uint8_t* in, std::size_t size) noexcept override {
    bytes.assign(in, in + size);
    return d::CommitStatus::Committed;
  }
};
void set(p::FieldValue& field, const std::string& value) {
  field.present = true;
  field.length = value.size();
  std::memcpy(field.text.data(), value.data(), value.size());
}
void num(p::FieldValue& field, std::uint32_t value) {
  field.present = true;
  field.number = value;
}
Bytes cobs(Bytes raw) {
  const auto crc = p::crc32(raw.data(), raw.size());
  for (unsigned i = 0; i < 4; ++i)
    raw.push_back(static_cast<std::uint8_t>(crc >> (8 * i)));
  Bytes out(1);
  std::size_t code = 0;
  std::uint8_t run = 1;
  for (const auto byte : raw) {
    if (byte) {
      out.push_back(byte);
      ++run;
    }
    if (!byte || run == 255) {
      out[code] = run;
      code = out.size();
      out.push_back(0);
      run = 1;
    }
  }
  out[code] = run;
  out.push_back(0);
  return out;
}
Bytes bulk(const Bytes& data) {
  Bytes raw{0x52, 0x4d, 1, 0};
  raw.push_back(static_cast<std::uint8_t>(data.size() + 1));
  raw.push_back(static_cast<std::uint8_t>((data.size() + 1) >> 8));
  raw.push_back(p::kBulkPayload);
  raw.insert(raw.end(), data.begin(), data.end());
  return cobs(raw);
}
struct Wire {
  p::FrameDecoder decoder;
  p::Message last{};
  unsigned count = 0;
};
bool write(d::HostLink, const std::uint8_t* data, std::size_t size, void* context) {
  auto& wire = *static_cast<Wire*>(context);
  wire.decoder.feed(
      data, size,
      [](const p::Message& message, void* inner) {
        static_cast<Wire*>(inner)->last = message;
        ++static_cast<Wire*>(inner)->count;
      },
      &wire);
  return true;
}
std::string word(const p::FieldValue& field) {
  return std::string(reinterpret_cast<const char*>(field.text.data()), field.length);
}
// The same over the host protocol, as an agent sees it.
int wire() {
  Store store;
  d::Text<64> device{}, boot{};
  device.assign(reinterpret_cast<const std::uint8_t*>("device-A"), 8);
  boot.assign(reinterpret_cast<const std::uint8_t*>("boot-A"), 6);
  d::Configuration authority(store, boot);
  Flash flash;
  d::Updater updater(flash);
  d::Session session(authority, device, boot, nullptr, nullptr, nullptr, nullptr, nullptr, nullptr,
                     nullptr, nullptr, nullptr, &updater);
  Wire wire;
  static d::HostLinks links(session, write, &wire);
  const auto say = [&](d::HostLink link, const p::Message& message) {
    Bytes bytes(p::kMaxEncoded + 1);
    std::size_t size = 0;
    p::encode_frame(message, bytes.data(), bytes.size(), size);
    links.feed(link, bytes.data(), size, 100);
  };
  const auto open = [&](d::HostLink link, const char* name) {
    p::Message hello{};
    hello.type = p::MessageType::Hello;
    set(hello.fields[p::kHelloLink], name);
    set(hello.fields[p::kHelloOwner], "agent-A");
    num(hello.fields[p::kHelloMinVersion], 1);
    num(hello.fields[p::kHelloMaxVersion], 1);
    say(link, hello);
  };
  const auto sync = [&](d::HostLink link, const char* name) {
    p::Message request{};
    request.type = p::MessageType::Sync;
    set(request.fields[p::kSyncLink], name);
    set(request.fields[p::kSyncBoot], "boot-A");
    num(request.fields[p::kSyncRequest], 1);
    say(link, request);
  };
  auto bytes = image(d::firmware_marker());
  const auto key = hash(bytes);
  std::string hex;
  for (const auto byte : key) {
    hex += "0123456789abcdef"[byte >> 4];
    hex += "0123456789abcdef"[byte & 15];
  }
  const auto ask = [&](d::HostLink link, const char* name, std::uint32_t action) {
    p::Message request{};
    request.type = p::MessageType::UpdateRequest;
    set(request.fields[p::kUpdateRequestLink], name);
    set(request.fields[p::kUpdateRequestBoot], "boot-A");
    num(request.fields[p::kUpdateRequestRequest], 7 + action);
    num(request.fields[p::kUpdateRequestAction], action);
    if (action == 1) {
      num(request.fields[p::kUpdateRequestSize], 5000);
      set(request.fields[p::kUpdateRequestSha256], hex);
    }
    say(link, request);
  };
  const auto state = [&] { return word(wire.last.fields[p::kUpdateStatusState]); };
  const auto reason = [&] { return word(wire.last.fields[p::kUpdateStatusReason]); };
  const auto give = [&](d::HostLink link, std::uint32_t at) {
    const auto frame = bulk(block(bytes, key, at));
    links.feed(link, frame.data(), frame.size(), 100);
  };
  session.tick(100);
  open(d::HostLink::Ble, "ble-1");
  CHECK(wire.last.type == p::MessageType::Welcome);
  CHECK(wire.last.fields[p::kWelcomeFeatures].number & 33554432);
  ask(d::HostLink::Ble, "ble-1", 0);
  CHECK(wire.count == 1);  // Not before the agent is synchronized.
  sync(d::HostLink::Ble, "ble-1");
  ask(d::HostLink::Ble, "ble-1", 0);
  CHECK(wire.last.type == p::MessageType::UpdateStatus && state() == "idle");
  CHECK(word(wire.last.fields[p::kUpdateStatusBoard]) == "heltec-v3");
  CHECK(wire.last.fields[p::kUpdateStatusRequest].number == 7);
  CHECK(!wire.last.fields[p::kUpdateStatusSha256].present);
  ask(d::HostLink::Ble, "ble-1", 1);
  CHECK(state() == "refused" && reason() == "needs-button");
  give(d::HostLink::Ble, 0);
  CHECK(state() == "refused" && reason() == "not-started" && !flash.open);
  updater.approve(100);
  ask(d::HostLink::Ble, "ble-1", 0);
  CHECK(wire.last.fields[p::kUpdateStatusApproved].number == 120);
  ask(d::HostLink::Ble, "ble-1", 1);
  CHECK(state() == "receiving" && word(wire.last.fields[p::kUpdateStatusSha256]) == hex);
  give(d::HostLink::Ble, 0);
  CHECK(wire.last.fields[p::kUpdateStatusReceived].number == 1024 && state() == "receiving");
  CHECK(!wire.last.fields[p::kUpdateStatusRequest].number);
  // The link that does not own the session cannot send blocks.
  const auto before = wire.count;
  give(d::HostLink::Usb, 1024);
  CHECK(wire.count == before && updater.received() == 1024);
  // A cable takes over, and finishes what the phone began.
  open(d::HostLink::Usb, "usb-1");
  give(d::HostLink::Usb, 1024);
  CHECK(updater.received() == 1024);  // Not before it is synchronized either.
  sync(d::HostLink::Usb, "usb-1");
  ask(d::HostLink::Usb, "usb-1", 1);
  CHECK(state() == "receiving" && wire.last.fields[p::kUpdateStatusReceived].number == 1024);
  for (std::uint32_t at = 1024; at < 5000; at += 1024)
    give(d::HostLink::Usb, at);
  ask(d::HostLink::Usb, "usb-1", 2);
  CHECK(state() == "restarting" && flash.accepted);
  // An agent from before blocks existed would call these bytes damaged, and so does a decoder
  // without somewhere to put them.
  p::FrameDecoder plain;
  const auto frame = bulk(block(bytes, key, 0));
  const auto counts =
      plain.feed(frame.data(), frame.size(), [](const p::Message&, void*) {}, nullptr);
  CHECK(!counts.accepted && counts.rejected == 1);
  return 0;
}
}  // namespace
int main(int argc, char** argv) {
  const std::string name = argc > 1 ? argv[1] : "";
  const int result = name == "whole"        ? whole()
                     : name == "resume"     ? resume()
                     : name == "permission" ? permission()
                     : name == "refuse"     ? refuse()
                     : name == "idle"       ? idle()
                     : name == "wire"       ? wire()
                                            : 2;
  if (!result)
    std::cout << "ok " << name << '\n';
  return result;
}
