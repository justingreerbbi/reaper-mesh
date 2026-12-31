import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { routeLine } from '../../agents/web/route-words.ts';
import { pathName, pathNodes } from '../../packages/agent-core/route-path.ts';

const hmac = (key: Uint8Array, message: Uint8Array) =>
  new Uint8Array(createHmac('sha256', key).update(message).digest());
const { route } = JSON.parse(
  readFileSync(new URL('../../packages/protocol/fixtures/frame-v3.json', import.meta.url), 'utf8'),
) as { route: { node: string; pathKey: string; name: number } };
const NODE = `node-${BigInt(route.node).toString(16).padStart(16, '0')}`;
const OTHER = 'node-00000000bb03c05d';
/** Three bytes, lowest first, as the radio reports them. */
const NAME = [0, 8, 16]
  .map(shift => ((route.name >> shift) & 255).toString(16).padStart(2, '0'))
  .join('');

test('the app works out the same name that the firmware signs with', () => {
  assert.equal(pathName(hmac, route.pathKey, NODE), NAME);
  assert.equal(pathName(hmac, route.pathKey, 'broadcast'), undefined);
  // The same radio signs another message differently.
  assert.notEqual(pathName(hmac, 'ab'.repeat(32), NODE), NAME);
});
test('radios on the way are found among the known ones, in order, and strangers stay unknown', () => {
  const other = pathName(hmac, route.pathKey, OTHER)!;
  const way = { pathKey: route.pathKey, path: `${other}ffffff${NAME}` };
  assert.deepEqual(pathNodes(hmac, way, [NODE, OTHER]), [OTHER, undefined, NODE]);
  assert.deepEqual(pathNodes(hmac, way, []), [undefined, undefined, undefined]);
  assert.deepEqual(pathNodes(hmac, { pathKey: route.pathKey }, [NODE]), []);
});
test('a route reads from the sender to the person it was for', () => {
  assert.equal(
    routeLine(['Relay Ridge', undefined], 'Alpha 1'),
    "You → Relay Ridge → a radio you haven't met → Alpha 1",
  );
  assert.equal(routeLine([], 'Alpha 1'), 'You → Alpha 1');
});
