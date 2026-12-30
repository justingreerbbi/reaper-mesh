import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const directory = mkdtempSync(join(tmpdir(), 'reaper-mesh-'));
const binary = join(directory, 'mesh-test');
after(() => rmSync(directory, { recursive: true, force: true }));
const sanitizers =
  process.platform === 'darwin' && process.env.REAPER_ASAN !== '1'
    ? 'undefined'
    : 'address,undefined';
execFileSync(
  process.env.CXX || 'c++',
  [
    '-std=c++17',
    '-O1',
    '-Wall',
    '-Wextra',
    '-Werror',
    '-pedantic',
    `-fsanitize=${sanitizers}`,
    '-fno-sanitize-recover=all',
    '-fno-omit-frame-pointer',
    '-Ifirmware/components/reaper_protocol/include',
    '-Ifirmware/components/reaper_mesh/include',
    '-Ifirmware/components/reaper_crypto/include',
    'firmware/components/reaper_protocol/protocol.cpp',
    'firmware/components/reaper_mesh/radio_packet.cpp',
    'firmware/components/reaper_mesh/frame.cpp',
    'firmware/tests/crypto_host/crypto_host.cpp',
    'firmware/components/reaper_mesh/mesh.cpp',
    'firmware/components/reaper_mesh/regional.cpp',
    'firmware/tests/mesh_test.cpp',
    '-o',
    binary,
  ],
  { stdio: 'pipe', timeout: 30000 },
);
for (const [scenario, description] of Object.entries({
  relayonly:
    'lets a relay-key-only radio forward what it cannot read, and refuses outsiders and forgeries',
  unjoined: 'relays a channel a team radio has not joined without delivering it',
  opaque: 'carries bytes that are neither text nor a known envelope',
  line: 'reassembles and acknowledges across a hidden-link three-node topology',
  loss: 'recovers lost, reordered and duplicated fragments without duplicate delivery',
  asymmetric: 'does not claim destination delivery when ACK return path is lost',
  broadcast: 'bounds triangle flooding and never generates broadcast ACKs',
  hops: 'enforces hop budget and expires unreachable messages',
  races: 'retains early ACKs and gives exact expiry precedence',
  encrypted: 'relays encrypted binary payloads unchanged and acknowledges device delivery',
  soak: 'survives 120 seeded long-lived loss/corruption/retry cycles with bounded traffic and no false ACKs',
  halfduplex:
    'delivers 1,024-byte messages across one and two relays with real airtime and half-duplex radios',
  replay: 'refuses recorded team frames, without shutting out restarts or Open senders',
  places: 'keeps taking in and passing on messages, whoever fills its places',
  bounds: 'bounds queues, suppresses retired IDs and rejects conflicting reassembly',
})) {
  test(`C++ mesh ${description}`, () => {
    assert.equal(
      execFileSync(binary, [scenario], { encoding: 'utf8', timeout: 10000 }).trim(),
      `ok ${scenario}`,
    );
  });
}
