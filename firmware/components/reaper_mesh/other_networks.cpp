#include "reaper/other_networks.hpp"
#include <cstdio>
#include <cstring>
namespace reaper::mesh {
namespace {
using Block = std::array<std::uint8_t, crypto::kAesBlockBytes>;
// Published default keys: Meshtastic's channel key 1, and MeshCore's Public channel. MeshCore keys
// its MAC with the key followed by zeros.
constexpr crypto::Key128 kMeshtasticKey{0xd4, 0xf1, 0xbb, 0x3a, 0x20, 0x29, 0x07, 0x59,
                                        0xf0, 0xbc, 0xff, 0xab, 0xcf, 0x4e, 0x69, 0x01};
constexpr crypto::Key128 kMeshCoreKey{0x8b, 0x33, 0x87, 0xe9, 0xc5, 0xcd, 0xea, 0x6a,
                                      0xc9, 0xe5, 0xed, 0xba, 0xa1, 0x15, 0xcd, 0x72};
// How each network marks its default channel: Meshtastic mixes the name "LongFast" with the key,
// and MeshCore takes the first byte of the key's SHA-256.
constexpr std::uint8_t kMeshtasticChannel = 0x08, kMeshCoreChannel = 0x11;
constexpr std::size_t kHeader = 16;  // Meshtastic's packet header.
constexpr std::uint32_t kEveryone = 0xffffffff;
constexpr std::uint8_t kHops = 3;  // Meshtastic's default.
constexpr std::uint8_t kPortText = 1, kPortUser = 4;
constexpr std::size_t kMeshtasticText = 200, kMeshCoreText = 160;  // What their own apps accept.
constexpr std::size_t kNameBytes = 32;
constexpr char kEllipsis[] = "\xe2\x80\xa6";
// A message needs some time on MeshCore. 2026-12-30, for a node that has never learned it.
constexpr std::uint32_t kEarliest = 1798588800;

std::uint32_t read32(const std::uint8_t* p) {
  return std::uint32_t(p[0]) | std::uint32_t(p[1]) << 8 | std::uint32_t(p[2]) << 16 |
         std::uint32_t(p[3]) << 24;
}
void write32(std::uint8_t* p, std::uint32_t value) {
  for (unsigned i = 0; i < 4; ++i)
    p[i] = static_cast<std::uint8_t>(value >> (8 * i));
}
std::uint64_t hash(const std::uint8_t* p, std::size_t size) {  // FNV-1a.
  std::uint64_t value = 14695981039346656037ULL;
  for (std::size_t i = 0; i < size; ++i)
    value = (value ^ p[i]) * 1099511628211ULL;
  return value;
}
// The size of the valid UTF-8 character at the start, or zero.
std::size_t character(const std::uint8_t* p, std::size_t size) {
  const auto first = p[0];
  const std::size_t length = first < 0x80                    ? 1
                             : first >= 0xc2 && first < 0xe0 ? 2
                             : first >= 0xe0 && first < 0xf0 ? 3
                             : first >= 0xf0 && first < 0xf5 ? 4
                                                             : 0;
  if (!length || length > size)
    return 0;
  for (std::size_t i = 1; i < length; ++i)
    if ((p[i] & 0xc0) != 0x80)
      return 0;
  if ((first == 0xe0 && p[1] < 0xa0) || (first == 0xed && p[1] >= 0xa0) ||
      (first == 0xf0 && p[1] < 0x90) || (first == 0xf4 && p[1] >= 0x90))
    return 0;
  return length;
}
// The most of `text` that fits in `limit` bytes as whole characters.
std::size_t whole(const std::uint8_t* text, std::size_t size, std::size_t limit) {
  std::size_t kept = 0;
  while (kept < size) {
    const auto length = character(text + kept, size - kept);
    if (!length || kept + length > limit)
      break;
    kept += length;
  }
  return kept;
}
// Text from a stranger, as something every agent can show: anything that is not a character or a
// line break becomes a question mark.
std::size_t clean(const std::uint8_t* text, std::size_t size, std::uint8_t* out,
                  std::size_t limit) {
  std::size_t written = 0;
  for (std::size_t i = 0; i < size;) {
    const auto length = character(text + i, size - i);
    const bool control =
        length == 1 && ((text[i] < 32 && text[i] != 9 && text[i] != 10) || text[i] == 127);
    const std::size_t next = length && !control ? length : 1;
    if (written + next > limit)
      break;
    if (length && !control)
      std::memcpy(out + written, text + i, next);
    else
      out[written] = '?';
    written += next;
    i += next;
  }
  return written;
}
// A name on one line and without a colon, which ends the name in what agents see.
ShortText clean_name(const std::uint8_t* text, std::size_t size) {
  ShortText name{};
  auto* bytes = reinterpret_cast<std::uint8_t*>(name.bytes.data());
  name.size = clean(text, size, bytes, kNameBytes);
  for (std::size_t i = 0; i < name.size; ++i)
    if (bytes[i] == ':' || bytes[i] == 9 || bytes[i] == 10)
      bytes[i] = ' ';
  while (name.size && bytes[name.size - 1] == ' ')
    bytes[--name.size] = 0;
  return name;
}
bool fill(OtherMessage& out, const ShortText& name, const std::uint8_t* text, std::size_t size) {
  std::memcpy(out.text.data(), name.bytes.data(), name.size);
  out.text[name.size] = ':';
  out.text[name.size + 1] = ' ';
  const auto start = name.size + 2;
  const auto kept = clean(text, size, out.text.data() + start, out.text.size() - start);
  out.size = start + kept;
  return kept != 0;
}
// Meshtastic encrypts with AES-128 in counter mode. The counter block is the packet ID as 64 bits,
// the sender's node number, and a 32-bit big-endian block count.
bool meshtastic_crypt(std::uint32_t node, std::uint32_t id, std::uint8_t* bytes, std::size_t size) {
  for (std::size_t offset = 0; offset < size; offset += 16) {
    Block counter{}, stream{};
    write32(counter.data(), id);
    write32(counter.data() + 8, node);
    counter[15] = static_cast<std::uint8_t>(offset / 16);
    if (!crypto::aes128_encrypt(kMeshtasticKey, counter.data(), stream.data()))
      return false;
    for (std::size_t i = 0; i < 16 && offset + i < size; ++i)
      bytes[offset + i] ^= stream[i];
  }
  return true;
}
// One field of a protocol buffer message. Bytes point into the message.
struct Field {
  std::uint32_t number = 0;
  std::uint64_t value = 0;
  const std::uint8_t* bytes = nullptr;
  std::size_t size = 0;
};
class Fields {
 public:
  Fields(const std::uint8_t* bytes, std::size_t size) : bytes_(bytes), size_(size) {}
  bool next(Field& field) {
    field = {};
    std::uint64_t key = 0;
    if (at_ == size_)
      return false;
    if (!varint(key) || !(key >> 3) || key >> 32)
      return fail();
    field.number = static_cast<std::uint32_t>(key >> 3);
    std::uint64_t length = 0;
    switch (key & 7) {
      case 0:
        return varint(field.value) || fail();
      case 1:
        length = 8;
        break;
      case 5:
        length = 4;
        break;
      case 2:
        if (!varint(length))
          return fail();
        break;
      default:
        return fail();
    }
    if (length > size_ - at_)
      return fail();
    field.bytes = bytes_ + at_;
    field.size = static_cast<std::size_t>(length);
    at_ += field.size;
    return true;
  }
  bool complete() const { return !failed_ && at_ == size_; }

 private:
  const std::uint8_t* bytes_;
  std::size_t size_, at_ = 0;
  bool failed_ = false;
  bool fail() {
    failed_ = true;
    return false;
  }
  bool varint(std::uint64_t& value) {
    value = 0;
    for (unsigned shift = 0; shift < 64; shift += 7) {
      if (at_ == size_)
        return fail();
      const auto byte = bytes_[at_++];
      value |= std::uint64_t(byte & 0x7f) << shift;
      if (!(byte & 0x80))
        return true;
    }
    return fail();
  }
};
std::size_t put_bytes(std::uint8_t* out, std::uint8_t field, const void* bytes, std::size_t size) {
  std::size_t at = 0;
  out[at++] = static_cast<std::uint8_t>(field << 3 | 2);
  if (size >= 128)
    out[at++] = static_cast<std::uint8_t>(size | 0x80);
  out[at++] = static_cast<std::uint8_t>(size >= 128 ? size >> 7 : size);
  std::memcpy(out + at, bytes, size);
  return at + size;
}
bool meshtastic_frame(std::uint8_t port, const std::uint8_t* payload, std::size_t size,
                      std::uint32_t node, std::uint32_t id, OtherFrame& frame) {
  if (!node || node == kEveryone || !id || !size || kHeader + size + 5 > kMaxOtherBytes)
    return false;
  frame = {};
  frame.net = Net::Meshtastic;
  auto* bytes = frame.bytes.data();
  write32(bytes, kEveryone);
  write32(bytes + 4, node);
  write32(bytes + 8, id);
  bytes[12] = kHops << 5 | kHops;
  bytes[13] = kMeshtasticChannel;
  bytes[14] = 0;
  bytes[15] = static_cast<std::uint8_t>(node);  // Who relayed this copy: its sender.
  auto* data = bytes + kHeader;
  data[0] = 1 << 3;  // The port number.
  data[1] = port;
  const auto length = 2 + put_bytes(data + 2, 2, payload, size);
  frame.size = kHeader + length;
  return meshtastic_crypt(node, id, data, length);
}
// Copies text to a limit, ending in an ellipsis if it had to be shortened.
std::size_t shorten(const std::uint8_t* text, std::size_t size, std::uint8_t* out,
                    std::size_t limit) {
  constexpr std::size_t mark = sizeof(kEllipsis) - 1;
  if (size <= limit) {
    std::memcpy(out, text, size);
    return size;
  }
  if (limit < mark)
    return 0;
  const auto kept = whole(text, size, limit - mark);
  std::memcpy(out, text, kept);
  std::memcpy(out + kept, kEllipsis, mark);
  return kept + mark;
}
ShortText own_name(const char* name) {
  auto text = clean_name(reinterpret_cast<const std::uint8_t*>(name), std::strlen(name));
  if (!text.size)
    text = clean_name(reinterpret_cast<const std::uint8_t*>("Reaper Mesh"), 11);
  return text;
}
}  // namespace
bool OtherNetworks::meshtastic_text(const std::uint8_t* text, std::size_t size, std::uint32_t node,
                                    std::uint32_t id, OtherFrame& frame) {
  std::array<std::uint8_t, kMeshtasticText> body{};
  const auto length = text && size ? shorten(text, size, body.data(), body.size()) : 0;
  return meshtastic_frame(kPortText, body.data(), length, node, id, frame);
}
// Meshtastic apps know a sender by number until it sends its name.
bool OtherNetworks::meshtastic_name(const char* name, std::uint32_t node, std::uint32_t id,
                                    OtherFrame& frame) {
  const auto text = own_name(name);
  std::array<std::uint8_t, 80> user{};
  char number[10]{}, tail[5]{};
  std::snprintf(number, sizeof(number), "!%08lx", static_cast<unsigned long>(node));
  std::snprintf(tail, sizeof(tail), "%04lx", static_cast<unsigned long>(node & 0xffff));
  auto size = put_bytes(user.data(), 1, number, 9);
  size += put_bytes(user.data() + size, 2, text.bytes.data(), text.size);
  size += put_bytes(user.data() + size, 3, tail, 4);
  user[size++] = 5 << 3;  // Hardware model 255, for private hardware.
  user[size++] = 0xff;
  user[size++] = 0x01;
  return meshtastic_frame(kPortUser, user.data(), size, node, id, frame);
}
bool OtherNetworks::meshcore_text(const std::uint8_t* text, std::size_t size, const char* name,
                                  std::uint32_t time, OtherFrame& frame) {
  if (!text || !size)
    return false;
  const auto sender = own_name(name);
  std::array<std::uint8_t, 5 + kMeshCoreText + 11> plain{};  // Whole blocks, padded with zeros.
  write32(plain.data(), time);
  plain[4] = 0;  // Plain text.
  std::memcpy(plain.data() + 5, sender.bytes.data(), sender.size);
  auto at = 5 + sender.size;
  plain[at++] = ':';
  plain[at++] = ' ';
  at += shorten(text, size, plain.data() + at, 5 + kMeshCoreText - at);
  const auto sealed = (at + 15) / 16 * 16;
  frame = {};
  frame.net = Net::MeshCore;
  auto* bytes = frame.bytes.data();
  bytes[0] = 5 << 2 | 1;  // A group message to everyone.
  bytes[1] = 0;           // No repeaters so far.
  bytes[2] = kMeshCoreChannel;
  for (std::size_t offset = 0; offset < sealed; offset += 16)
    if (!crypto::aes128_encrypt(kMeshCoreKey, plain.data() + offset, bytes + 5 + offset))
      return false;
  crypto::Key secret{}, mac{};
  std::memcpy(secret.data(), kMeshCoreKey.data(), kMeshCoreKey.size());
  const crypto::Slice part{bytes + 5, sealed};
  if (!crypto::hmac_sha256(secret.data(), secret.size(), &part, 1, mac))
    return false;
  bytes[3] = mac[0];
  bytes[4] = mac[1];
  frame.size = 5 + sealed;
  return true;
}
std::uint32_t OtherNetworks::packet_id() {
  for (;;) {
    std::uint8_t count[4];
    write32(count, ++counter_);
    const crypto::Slice parts[] = {{reinterpret_cast<const std::uint8_t*>("other packet"), 12},
                                   {count, 4}};
    crypto::Key out{};
    if (!crypto::hmac_sha256(seed_.data(), seed_.size(), parts, 2, out))
      return 0;
    if (const auto id = read32(out.data()))
      return id;
  }
}
bool OtherNetworks::seen(Net net, std::uint64_t mark) {
  mark = mark * kNetCount + static_cast<std::uint64_t>(net);
  if (!mark)
    mark = 1;
  for (const auto known : seen_)
    if (known == mark)
      return true;
  seen_[next_seen_] = mark;
  next_seen_ = (next_seen_ + 1) % seen_.size();
  return false;
}
bool OtherNetworks::receive(Net net, const std::uint8_t* bytes, std::size_t size, std::uint64_t now,
                            OtherMessage& out) {
  if (!bytes || size > kMaxOtherBytes)
    return false;
  out = {};
  out.net = net;
  return net == Net::Meshtastic ? receive_meshtastic(bytes, size, out)
         : net == Net::MeshCore ? receive_meshcore(bytes, size, now, out)
                                : false;
}
bool OtherNetworks::receive_meshtastic(const std::uint8_t* bytes, std::size_t size,
                                       OtherMessage& out) {
  if (size <= kHeader || read32(bytes) != kEveryone || bytes[13] != kMeshtasticChannel)
    return false;
  const auto from = read32(bytes + 4), id = read32(bytes + 8);
  if (!from || from == kEveryone || from == node_ || !id)
    return false;
  std::array<std::uint8_t, kMaxOtherBytes> plain{};
  const auto length = size - kHeader;
  std::memcpy(plain.data(), bytes + kHeader, length);
  if (!meshtastic_crypt(from, id, plain.data(), length))
    return false;
  // There is no integrity check, so only a complete, well-formed message counts.
  std::uint64_t port = 0;
  Field field{}, payload{};
  Fields fields(plain.data(), length);
  while (fields.next(field)) {
    if (field.number == 1 && !field.bytes)
      port = field.value;
    else if (field.number == 2 && field.bytes)
      payload = field;
  }
  if (!fields.complete() || !payload.size || (port != kPortText && port != kPortUser) ||
      seen(Net::Meshtastic, std::uint64_t(from) << 32 | id))
    return false;
  Name* known = nullptr;
  for (auto& name : names_)
    if (name.node == from)
      known = &name;
  if (port == kPortUser) {
    ShortText name{};
    Fields user(payload.bytes, payload.size);
    while (user.next(field))
      if (field.number == 2 && field.bytes)
        name = clean_name(field.bytes, field.size);
    if (!user.complete() || !name.size)
      return false;
    if (!known) {
      known = &names_[next_name_];
      next_name_ = (next_name_ + 1) % names_.size();
    }
    known->node = from;
    known->text = name;
    return false;
  }
  out.sender = from;
  out.id = id;
  ShortText name{};
  if (known)
    name = known->text;
  else
    name.size = static_cast<std::size_t>(std::snprintf(name.bytes.data(), name.bytes.size(),
                                                       "!%08lx", static_cast<unsigned long>(from)));
  return fill(out, name, payload.bytes, payload.size);
}
bool OtherNetworks::receive_meshcore(const std::uint8_t* bytes, std::size_t size, std::uint64_t now,
                                     OtherMessage& out) {
  // Header: version, type and route. Two of the routes add four bytes of transport codes.
  if (size < 2 || bytes[0] >> 6 || (bytes[0] >> 2 & 15) != 5)
    return false;
  const auto route = bytes[0] & 3;
  std::size_t at = 1 + (route == 0 || route == 3 ? 4 : 0);
  if (at >= size || bytes[at] >> 6 == 3)
    return false;
  at += 1 + std::size_t(bytes[at] & 63) * ((bytes[at] >> 6) + 1);
  if (at + 3 + 16 > size || bytes[at] != kMeshCoreChannel)
    return false;
  const auto* sealed = bytes + at + 3;
  const auto length = size - at - 3;
  if (length % 16 || length > 192)
    return false;
  crypto::Key secret{}, mac{};
  std::memcpy(secret.data(), kMeshCoreKey.data(), kMeshCoreKey.size());
  const crypto::Slice part{sealed, length};
  if (!crypto::hmac_sha256(secret.data(), secret.size(), &part, 1, mac) ||
      !crypto::equal(mac.data(), bytes + at + 1, 2))
    return false;
  std::array<std::uint8_t, 192> plain{};
  for (std::size_t offset = 0; offset < length; offset += 16)
    if (!crypto::aes128_decrypt(kMeshCoreKey, sealed + offset, plain.data() + offset))
      return false;
  if (plain[4] >> 2)  // The upper bits are the kind of text; zero is plain.
    return false;
  const auto* text = plain.data() + 5;
  std::size_t text_size = 0;
  while (5 + text_size < length && text[text_size])
    ++text_size;
  const auto mark = hash(bytes + at, size - at);
  if (!text_size || seen(Net::MeshCore, mark))
    return false;
  const auto time = read32(plain.data());
  if (time > kEarliest) {
    heard_time_ = time;
    heard_time_at_ = now;
  }
  std::size_t split = 0;
  while (split + 1 < text_size && !(text[split] == ':' && text[split + 1] == ' '))
    ++split;
  const bool named = split && split + 1 < text_size;
  auto name = named ? clean_name(text, split) : ShortText{};
  if (!name.size)
    name = clean_name(reinterpret_cast<const std::uint8_t*>("Unknown"), 7);
  out.sender = static_cast<std::uint32_t>(
      hash(reinterpret_cast<const std::uint8_t*>(name.bytes.data()), name.size));
  out.id = static_cast<std::uint32_t>(mark);
  const auto skip = named ? split + 2 : 0;
  return fill(out, name, text + skip, text_size - skip);
}
OtherNetworks::Pending* OtherNetworks::queue(std::uint64_t now) {
  for (auto& pending : pending_)
    if (!pending.used) {
      pending = {};
      pending.deadline = now + kSendMs;
      return &pending;
    }
  return nullptr;
}
bool OtherNetworks::send(const std::uint8_t* text, std::size_t size, const char* name,
                         std::uint32_t unix_time, std::uint64_t now) {
  if (!text || !size)
    return false;
  if (unix_time < kEarliest)
    unix_time = heard_time_
                    ? heard_time_ + static_cast<std::uint32_t>((now - heard_time_at_) / 1000)
                    : kEarliest;
  const auto add = [&](auto&& make) {
    auto* pending = queue(now);
    return pending && (pending->used = make(pending->frame));
  };
  bool sent = add([&](OtherFrame& f) { return meshcore_text(text, size, name, unix_time, f); });
  if (sent) {
    // Repeaters send this back, and it is not news here.
    for (const auto& pending : pending_)
      if (pending.used && pending.frame.net == Net::MeshCore)
        seen(Net::MeshCore, hash(pending.frame.bytes.data() + 2, pending.frame.size - 2));
  }
  if (!named_at_ || now >= named_at_ + kNameMs) {
    if (add([&](OtherFrame& f) { return meshtastic_name(name, node_, packet_id(), f); }))
      named_at_ = now ? now : 1;
  }
  return add([&](OtherFrame& f) { return meshtastic_text(text, size, node_, packet_id(), f); }) ||
         sent;
}
const OtherFrame* OtherNetworks::next_tx(std::uint64_t now) {
  // Slots are filled in order and emptied from the front.
  while (pending_[0].used && now >= pending_[0].deadline)
    complete_tx(true, now);
  return pending_[0].used && now >= pending_[0].due ? &pending_[0].frame : nullptr;
}
void OtherNetworks::complete_tx(bool success, std::uint64_t now) {
  auto& first = pending_[0];
  if (!first.used)
    return;
  if (!success && ++first.failures < 3) {
    first.due = now + 200;
    return;
  }
  for (std::size_t i = 1; i < pending_.size(); ++i)
    pending_[i - 1] = pending_[i];
  pending_.back() = {};
}
void OtherNetworks::clear() {
  pending_ = {};
}
}  // namespace reaper::mesh
