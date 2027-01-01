import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const directory = mkdtempSync(join(tmpdir(), 'reaper-session-'));
const binary = join(directory, 'session-test');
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
    '-Ifirmware/components/reaper_device/include',
    'firmware/components/reaper_protocol/protocol.cpp',
    'firmware/components/reaper_device/configuration.cpp',
    'firmware/components/reaper_device/discovery.cpp',
    'firmware/components/reaper_device/link_test.cpp',
    'firmware/components/reaper_mesh/frame.cpp',
    'firmware/components/reaper_mesh/address_book.cpp',
    'firmware/tests/crypto_host/crypto_host.cpp',
    'firmware/components/reaper_mesh/regional.cpp',
    'firmware/components/reaper_mesh/radio_packet.cpp',
    'firmware/components/reaper_device/session.cpp',
    'firmware/components/reaper_device/update.cpp',
    'firmware/components/reaper_device/inbox.cpp',
    'firmware/components/reaper_device/messages.cpp',
    'firmware/tests/session_test.cpp',
    '-o',
    binary,
  ],
  { stdio: 'pipe', timeout: 30000 },
);
for (const [scenario, description] of Object.entries({
  sync: 'requires synchronization and returns authoritative snapshots',
  boost: 'advertises power levels, and refuses boost on a board without it',
  networks: 'offers other networks only on a board that can share its radio, and keeps the time',
  repeater: 'offers the repeater switch, and says how a repeater is doing',
  identity: 'rejects stale links, wrong boot, wrong owner and unsupported region',
  reconnect: 'retains receipts across reconnect for query-only recovery',
  storage: 'emits unknown then a storage error without serving stale snapshots',
  version: 'does not admit incompatible agents or consume their owner slots',
  alerts: 'alerts only an agent that asked, once, about messages after it synchronized',
  linktest: 'runs a link test for its owner and reports both directions only once answered',
  opaque: 'gives an agent that declared nothing a placeholder, and others the exact bytes',
  network: 'requires a cable or the button window to change keys, and never returns them',
})) {
  test(`C++ session ${description}`, () => {
    assert.equal(
      execFileSync(binary, [scenario], { encoding: 'utf8', timeout: 10000 }).trim(),
      `ok ${scenario}`,
    );
  });
}
