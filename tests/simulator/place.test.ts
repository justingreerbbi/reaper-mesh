import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PLACE_KEY, PlaceKeeper, validPlace, type Place } from '../../agents/web/place.ts';

class MemoryStorage {
  values = new Map<string, string>();
  writes = 0;
  getItem(key: string) {
    return this.values.get(key) ?? null;
  }
  setItem(key: string, value: string) {
    this.writes++;
    this.values.set(key, value);
  }
}
const conversation = { scope: 'usb:!a1', destination: '!b2', channel: 7, open: true };
const place: Place = { view: 'device', page: 'channel', channel: 7, conversation };

test('a reload returns to the same tab, page and conversation', () => {
  const tab = new MemoryStorage(),
    shared = new MemoryStorage();
  new PlaceKeeper(tab, shared, () => true).save(place);
  assert.deepEqual(new PlaceKeeper(tab, shared, () => true).read(), place);
  // A new window, such as the desktop app opened again, starts from the last one.
  assert.deepEqual(new PlaceKeeper(new MemoryStorage(), shared, () => true).read(), place);
});

test('a second tab keeps its own place and leaves the owning tab’s alone', () => {
  const shared = new MemoryStorage(),
    owner = new MemoryStorage(),
    second = new MemoryStorage();
  new PlaceKeeper(owner, shared, () => true).save({ view: 'map', page: 'home' });
  new PlaceKeeper(second, shared, () => false).save({ view: 'nodes', page: 'home' });
  assert.equal(new PlaceKeeper(second, shared, () => false).read()?.view, 'nodes');
  assert.equal(new PlaceKeeper(new MemoryStorage(), shared, () => true).read()?.view, 'map');
});

test('being in the app without a device lasts for a reload, not for a new window', () => {
  const tab = new MemoryStorage(),
    shared = new MemoryStorage();
  new PlaceKeeper(tab, shared, () => true).save({ view: 'map', page: 'home', browsing: true });
  assert.equal(new PlaceKeeper(tab, shared, () => true).read()?.browsing, true);
  const next = new PlaceKeeper(new MemoryStorage(), shared, () => true).read();
  assert.equal(next?.view, 'map');
  assert.equal(next?.browsing, undefined);
});

test('pages that show a key do not come back on their own', () => {
  assert.equal(validPlace({ ...place, page: 'channel-share' })?.page, 'channel');
  assert.equal(validPlace({ view: 'device', page: 'team-share' })?.page, 'network');
});

test('damaged or unknown places are ignored, one part at a time', () => {
  for (const bad of [null, 'map', {}, { view: 'gone', page: 'home' }])
    assert.equal(validPlace(bad), undefined);
  assert.deepEqual(validPlace({ view: 'device', page: 'gone' }), { view: 'device', page: 'home' });
  assert.equal(validPlace({ view: 'device', page: 'channel' })?.page, 'channels');
  for (const channel of [-1, 1.5, '7', 2 ** 32])
    assert.equal(
      validPlace({ ...place, conversation: { ...conversation, channel } })?.conversation,
      undefined,
    );
  const tab = new MemoryStorage();
  tab.values.set(PLACE_KEY, '{broken');
  assert.equal(new PlaceKeeper(tab, new MemoryStorage(), () => true).read(), undefined);
});

test('only a change is written, and blocked storage is not an error', () => {
  const tab = new MemoryStorage(),
    shared = new MemoryStorage();
  const keeper = new PlaceKeeper(tab, shared, () => true);
  keeper.save(place);
  keeper.save({ ...place });
  assert.equal(tab.writes, 1);
  tab.setItem = () => {
    throw Error('blocked');
  };
  keeper.save({ view: 'map', page: 'home' });
});
