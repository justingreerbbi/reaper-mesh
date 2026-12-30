import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const directory = mkdtempSync(join(tmpdir(), 'reaper-other-networks-'));
const binary = join(directory, 'other-networks-test');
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
    '-Ifirmware/components/reaper_mesh/include',
    '-Ifirmware/components/reaper_protocol/include',
    '-Ifirmware/components/reaper_crypto/include',
    'firmware/components/reaper_mesh/regional.cpp',
    'firmware/components/reaper_mesh/other_networks.cpp',
    'firmware/tests/crypto_host/crypto_host.cpp',
    'firmware/tests/other_networks_test.cpp',
    '-o',
    binary,
  ],
  { stdio: 'pipe', timeout: 30000 },
);
for (const [scenario, description] of Object.entries({
  send: 'write the same frames as each network’s own format, byte for byte',
  receive: 'read text and names once, whoever repeats it',
  rejects: 'refuse other channels, damage and private packets, and never pass on bad text',
  limits: 'shorten long text between characters',
  queue: 'send on each network in turn, name first, and give up in time',
  clock: 'fall back to the latest time heard',
  airtime: 'account for the airtime of both networks',
}))
  test(`other networks ${description}`, () => {
    assert.equal(
      execFileSync(binary, [scenario], { encoding: 'utf8', timeout: 20000 }).trim(),
      `ok ${scenario}`,
    );
  });
