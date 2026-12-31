import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const directory = mkdtempSync(join(tmpdir(), 'reaper-mesh-service-'));
const binary = join(directory, 'mesh-service-test');
after(() => rmSync(directory, { recursive: true, force: true }));
const sanitizers =
  process.platform === 'darwin' && process.env.REAPER_ASAN !== '1'
    ? 'undefined'
    : 'address,undefined';
const vendor = join(directory, 'sx126x.o');
execFileSync(
  process.env.CC || 'cc',
  [
    '-std=c11',
    '-O1',
    `-fsanitize=${sanitizers}`,
    '-fno-sanitize-recover=all',
    '-Ifirmware/components/reaper_radio/vendor',
    '-c',
    'firmware/components/reaper_radio/vendor/sx126x.c',
    '-o',
    vendor,
  ],
  { timeout: 30000, stdio: 'pipe' },
);
const shared = join(directory, 'mesh-service-shared-test');
// The second build shares its radio with other networks, as the Heltec V4 does (D75).
for (const [output, flags] of [
  [binary, []],
  [shared, ['-DREAPER_OTHER_NETWORKS=1', '-pthread']],
] as const)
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
      ...flags,
      '-Ifirmware/components/reaper_protocol/include',
      '-Ifirmware/components/reaper_device/include',
      '-Ifirmware/app',
      '-Ifirmware/tests/radio_stubs',
      '-Ifirmware/components/reaper_mesh/include',
      '-Ifirmware/components/reaper_crypto/include',
      '-Ifirmware/components/reaper_radio/include',
      '-Ifirmware/components/reaper_radio/vendor',
      'firmware/components/reaper_protocol/protocol.cpp',
      'firmware/components/reaper_mesh/radio_packet.cpp',
      'firmware/components/reaper_mesh/regional.cpp',
      'firmware/components/reaper_mesh/other_networks.cpp',
      'firmware/components/reaper_radio/radio.cpp',
      'firmware/components/reaper_radio/hal.cpp',
      'firmware/app/mesh_service.cpp',
      'firmware/components/reaper_mesh/frame.cpp',
      'firmware/components/reaper_mesh/address_book.cpp',
      'firmware/tests/crypto_host/crypto_host.cpp',
      'firmware/components/reaper_mesh/mesh.cpp',
      'firmware/components/reaper_device/configuration.cpp',
      'firmware/components/reaper_device/discovery.cpp',
      'firmware/components/reaper_device/link_test.cpp',
      'firmware/components/reaper_device/network.cpp',
      'firmware/components/reaper_device/messages.cpp',
      'firmware/components/reaper_device/inbox.cpp',
      'firmware/tests/mesh_service_test.cpp',
      vendor,
      '-o',
      output,
    ],
    { stdio: 'pipe', timeout: 30000 },
  );
for (const [scenario, description] of Object.entries({
  privacy: 'stops an old location-bearing control flight after a committed privacy change',
  discovery:
    'routes real driver control frames through the independent discovery cache without chat delivery',
  local: 'delivers to the local inbox without claiming RF transmission',
  gate: 'refuses remote transmit admission while the antenna is unconfirmed',
  tx: 'publishes TX_DONE then accepts only the matching destination ACK',
  policy: 'cancels in-flight work when radio policy changes',
  noboot: 'sends nothing when the boot counter could not be saved',
  identity: 'gives a message the same ID on the sender and the receiver',
  unset: 'stays silent until a network is chosen',
  teamrelay: 'relays with only the relay key, and needs the team key to read or send',
  rotation: 'keeps messages going across an epoch change, and forwards each proof at most once',
  linktest: 'answers link tests with no agent attached, and measures its own',
  repeater: 'passes messages on by itself as a repeater, answers checks and recovers alone',
  burst: 'puts every message of a busy network in the inbox, once',
  route: 'follows a learned route, says so, and builds none on a weak signal',
  longrange: 'follows the stored preset, and its longer waits',
  detached: 'sends no beacons or discovery replies without an agent attached',
})) {
  test(`Board mesh service ${description}`, () => {
    assert.equal(
      execFileSync(binary, [scenario], { encoding: 'utf8', timeout: 10000 }).trim(),
      `ok ${scenario}`,
    );
    assert.equal(
      execFileSync(shared, [scenario], { encoding: 'utf8', timeout: 10000 }).trim(),
      `ok ${scenario}`,
    );
  });
}
test('Board mesh service sends and receives Public on other networks only when asked to', () => {
  assert.equal(
    execFileSync(shared, ['networks'], { encoding: 'utf8', timeout: 10000 }).trim(),
    'ok networks',
  );
});
