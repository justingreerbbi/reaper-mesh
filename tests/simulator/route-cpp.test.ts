import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFile, execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';

const directory = mkdtempSync(join(tmpdir(), 'reaper-route-'));
const binary = join(directory, 'route-test');
after(() => rmSync(directory, { recursive: true, force: true }));
const sanitizers =
  process.platform === 'darwin' && process.env.REAPER_ASAN !== '1'
    ? 'undefined'
    : 'address,undefined';
execFileSync(
  process.env.CXX || 'c++',
  [
    '-std=c++17',
    '-O2',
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
    'firmware/components/reaper_mesh/address_book.cpp',
    'firmware/tests/crypto_host/crypto_host.cpp',
    'firmware/components/reaper_mesh/mesh.cpp',
    'firmware/components/reaper_mesh/regional.cpp',
    'firmware/tests/route_test.cpp',
    '-o',
    binary,
  ],
  { stdio: 'pipe', timeout: 30000 },
);
const run = promisify(execFile);
// `longnetwork` in the same file repeats `network` on Long range, and REAPER_NETWORKS adds more
// networks to either. They only give figures to quote, so they aren't run here.
for (const [scenario, description] of Object.entries({
  learn: 'finds the way with one message and sends the next ones along it alone, both ways',
  direct: 'talks straight to someone in reach without any radio repeating it',
  line: 'follows a route through several radios in a row',
  far: 'reaches over as many radios as each range setting allows, and no farther',
  lost: 'gets through and finds another way when a radio on the route goes away',
  moved: 'finds the way again after someone moves',
  restart: 'gets through when either end or a radio between forgets the route',
  expiry: 'forgets a route that is no longer fresh',
  weak: 'keeps weak links out of a route',
  oneway: 'gets through where the only answer comes back another way',
  team: 'learns through radios that hold only the relay key',
  private: 'never gives a route to Public, a channel or a message whose header names people',
  forged: 'gives nothing to a stranger who forges or changes a route',
  trace: 'shows a sender that asks which radios a message went through, in order',
  traceprivate: 'never names the two people, and names the rest only to who knows them already',
  tracenetwork: 'shows only ways that radios could have taken in a busy network',
  network: 'delivers as many messages in a busy network with much less time on air',
})) {
  test(`Learned routes ${description}`, { concurrency: true }, async () => {
    const { stdout } = await run(binary, [scenario], { encoding: 'utf8', timeout: 60000 });
    assert.equal(stdout.trim(), `ok ${scenario}`);
  });
}
