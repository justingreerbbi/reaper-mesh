import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const directory = mkdtempSync(join(tmpdir(), 'reaper-update-'));
const binary = join(directory, 'update-test');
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
    'firmware/components/reaper_device/host_links.cpp',
    'firmware/components/reaper_device/update.cpp',
    'firmware/components/reaper_device/inbox.cpp',
    'firmware/components/reaper_device/messages.cpp',
    'firmware/tests/update_test.cpp',
    '-o',
    binary,
  ],
  { stdio: 'pipe', timeout: 30000 },
);
for (const [scenario, description] of Object.entries({
  whole: 'takes a whole image, checks it and only then starts it',
  resume: 'carries on after a lost link without another press of the button',
  permission: 'needs a cable, the button or the switch',
  refuse: 'refuses other boards, older firmware, damage and files that are not firmware',
  idle: 'gives up a transfer nobody continues',
  wire: 'takes blocks only from the link that owns the session',
})) {
  test(`C++ updater ${description}`, () => {
    assert.equal(
      execFileSync(binary, [scenario], { encoding: 'utf8', timeout: 10000 }).trim(),
      `ok ${scenario}`,
    );
  });
}
