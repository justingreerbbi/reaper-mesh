// Following this browser's location is a choice for one board: it never reaches a board it wasn't made for.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { saveDraft, settleCommands } from '../../agents/web/config-save.ts';
import { clearLocalAppData } from '../../agents/web/local-data.ts';
import { ConfigModel } from '../../agents/web/model.ts';
import {
  FOLLOW_KEY,
  STARTING_KEY,
  followUpdate,
  followedDevices,
  followsBrowser,
  setFollowsBrowser,
  stoppedElsewhere,
  type Fix,
} from '../../agents/web/position-feed.ts';
import { PREFERENCES_KEY, readPreferences } from '../../agents/web/preferences.ts';
import { SerialAdapter } from '../../packages/agent-core/serial.ts';
import { coordinate } from '../../packages/protocol/position-config.ts';
import { FieldDevice } from '../../packages/simulator/field-device.ts';

const BOARD_A = 'node-00000000000000aa';
const BOARD_B = 'node-00000000000000bb';

/** What the portal keeps in the browser, with the parts the local wipe needs. */
class MemoryStorage {
  values = new Map<string, string>();
  get length() {
    return this.values.size;
  }
  key(index: number) {
    return [...this.values.keys()][index] ?? null;
  }
  getItem(key: string) {
    return this.values.get(key) ?? null;
  }
  setItem(key: string, value: string) {
    this.values.set(key, value);
  }
  removeItem(key: string) {
    this.values.delete(key);
  }
}

const pause = () => new Promise(resolve => setTimeout(resolve, 5));

/** A board that shares nothing, as a newly installed one does. */
function quietBoard(id: string) {
  const device = new FieldDevice({ pace: 0, scenario: false, id });
  device.config = { ...device.config, shareLocation: 0, positionSource: 0 };
  return device;
}

/** Connects the way the portal does: the stored choice for this board sets what the draft shows. */
async function connectedModel(device: FieldDevice, store: MemoryStorage) {
  const model = new ConfigModel(new SerialAdapter());
  await model.adapter.connect(device.createPort(), 'link-1');
  const { connection } = model.adapter;
  for (let i = 0; i < 100 && connection.sync.state !== 'ready'; i++) await pause();
  assert.equal(connection.sync.state, 'ready');
  assert.equal(connection.device, device.id);
  load(model, store);
  return model;
}
/** One pass of the app's render loop, as far as the draft goes. */
function load(model: ConfigModel, store: MemoryStorage) {
  model.followsBrowser = followsBrowser(store, model.adapter.connection.device);
  model.refresh();
}

/** Runs the app's settling pass until the save's outcome is known, then lets the re-sync land. */
async function settled(model: ConfigModel, saving: Promise<string>) {
  const { connection } = model.adapter;
  let result: string | undefined;
  void saving.then(value => (result = value));
  for (let i = 0; i < 400 && !result; i++) {
    settleCommands(model, connection.sync.state === 'ready', () => {});
    await pause();
  }
  for (let i = 0; i < 100 && model.pending; i++) await pause();
  await pause();
  return result;
}

const fixAt = (latitude: number, longitude: number): Fix => ({
  lngLat: [longitude, latitude],
  at: Date.now(),
});
/** Whether the portal would write this fix to the connected board now. */
const update = (model: ConfigModel, store: MemoryStorage, fix: Fix) =>
  followUpdate({ model, store, fix, now: Date.now(), lastSentAt: 0 });

test('a board with no stored choice is not followed, and the choice is kept per board', () => {
  const store = new MemoryStorage();
  assert.equal(followsBrowser(store, BOARD_A), false);
  assert.equal(followsBrowser(store, undefined), false);

  setFollowsBrowser(store, BOARD_A, true);
  setFollowsBrowser(store, BOARD_A, true);
  assert.deepEqual(followedDevices(store), [BOARD_A]);
  assert.equal(followsBrowser(store, BOARD_A), true);
  assert.equal(followsBrowser(store, BOARD_B), false);
  assert.deepEqual([...store.values.keys()].sort(), [FOLLOW_KEY, STARTING_KEY].sort());
  for (const key of store.values.keys()) assert.ok(key.startsWith('reaper-mesh.'));

  // Turning one board off leaves the others, and a board never listed writes nothing.
  setFollowsBrowser(store, BOARD_B, true);
  setFollowsBrowser(store, BOARD_A, false);
  assert.deepEqual(followedDevices(store), [BOARD_B]);
  const before = store.getItem(FOLLOW_KEY);
  setFollowsBrowser(store, BOARD_A, false);
  assert.equal(store.getItem(FOLLOW_KEY), before);

  // The list is bounded, and damaged storage follows nothing.
  for (let i = 0; i < 20; i++) setFollowsBrowser(store, `node-${i}`, true);
  assert.equal(followedDevices(store).length, 16);
  store.setItem(FOLLOW_KEY, 'not json');
  assert.equal(followsBrowser(store, 'node-19'), false);
  store.setItem(FOLLOW_KEY, '{"node-19":true}');
  assert.equal(followsBrowser(store, 'node-19'), false);
  const unreadable = {
    getItem: () => {
      throw new Error('blocked');
    },
  };
  assert.equal(followsBrowser(unreadable, BOARD_A), false);
});

test('following chosen on board A writes no position to board B', async () => {
  const store = new MemoryStorage();
  const boardA = quietBoard(BOARD_A);
  const boardB = quietBoard(BOARD_B);
  const a = await connectedModel(boardA, store);
  const here = fixAt(44.9778, -93.265);
  try {
    // Nothing is followed until it is chosen, even with a good fix.
    assert.equal(a.draft.position!.choice, 'off');
    assert.equal(update(a, store, here), undefined);

    // Choosing "This browser" on A and saving it is what starts following, for A alone.
    a.edit({
      ...a.draft,
      position: { choice: 'browser', share: false, latitude: '44.9778', longitude: '-93.265' },
    });
    assert.equal(await settled(a, saveDraft(a, store)), 'committed');
    assert.deepEqual(followedDevices(store), [BOARD_A]);
    assert.deepEqual(a.adapter.connection.sync.config!.position, {
      source: 1,
      share: true,
      latitude: coordinate('44.9778', 90),
      longitude: coordinate('-93.265', 180),
    });
    load(a, store);
    assert.equal(a.draft.position!.choice, 'browser');
    assert.deepEqual(a.changed, []);

    // A still follows: once this browser has moved, its new position is written.
    const moved = fixAt(44.99, -93.265);
    const next = update(a, store, moved);
    assert.deepEqual(next?.position, {
      source: 1,
      share: true,
      latitude: coordinate('44.99', 90),
      longitude: coordinate('-93.265', 180),
    });

    // The same browser then connects B, which nobody chose this for.
    const b = await connectedModel(boardB, store);
    try {
      const { connection } = b.adapter;
      const revision = connection.sync.revision;
      assert.equal(b.followsBrowser, false);
      assert.equal(b.draft.position!.choice, 'off');
      assert.equal(update(b, store, moved), undefined);
      assert.equal(update(b, store, here), undefined);
      assert.equal(connection.commands.history.length, 0);
      assert.equal(connection.sync.revision, revision);
      assert.equal(connection.sync.config!.position!.share, false);
      assert.equal(connection.sync.config!.position!.source, 0);
      assert.equal(boardB.config.shareLocation, 0);
      assert.equal(boardB.config.positionSource, 0);

      // Saving something else on B doesn't start it either.
      b.edit({ ...b.draft, label: 'Ridge repeater' });
      assert.equal(await settled(b, saveDraft(b, store)), 'committed');
      assert.deepEqual(followedDevices(store), [BOARD_A]);
      assert.equal(boardB.config.shareLocation, 0);
      assert.equal(update(b, store, moved), undefined);

      // Only B's own stored choice lets a write through, which shows the fix alone was enough.
      setFollowsBrowser(store, BOARD_B, true);
      assert.equal(update(b, store, moved)?.position?.share, true);
    } finally {
      await b.adapter.disconnect();
    }
  } finally {
    await a.adapter.disconnect();
  }
});

test('the choice survives a reload for its board, and a saved fixed position ends it', async () => {
  const store = new MemoryStorage();
  const boardA = quietBoard(BOARD_A);
  const first = await connectedModel(boardA, store);
  try {
    first.edit({
      ...first.draft,
      position: { choice: 'browser', share: false, latitude: '44.9778', longitude: '-93.265' },
    });
    assert.equal(await settled(first, saveDraft(first, store)), 'committed');
  } finally {
    await first.adapter.disconnect();
  }

  // A reload: nothing is kept but the browser's storage and what the board holds.
  const reloaded = await connectedModel(boardA, store);
  try {
    assert.equal(reloaded.followsBrowser, true);
    assert.equal(reloaded.draft.position!.choice, 'browser');
    assert.deepEqual(reloaded.changed, []);
    assert.ok(update(reloaded, store, fixAt(44.99, -93.265)));

    // Choosing a fixed position stops following as the save is sent, not when it lands.
    reloaded.edit({
      ...reloaded.draft,
      position: { choice: 'fixed', share: false, latitude: '44.9778', longitude: '-93.265' },
    });
    const saving = saveDraft(reloaded, store);
    assert.deepEqual(followedDevices(store), []);
    assert.equal(await settled(reloaded, saving), 'committed');
    load(reloaded, store);
    assert.equal(reloaded.draft.position!.choice, 'fixed');
    assert.equal(reloaded.adapter.connection.sync.config!.position!.share, false);
    assert.equal(update(reloaded, store, fixAt(44.99, -93.265)), undefined);
  } finally {
    await reloaded.adapter.disconnect();
  }
});

test('a save the board did not take does not start following', async () => {
  const store = new MemoryStorage();
  const boardA = quietBoard(BOARD_A);
  const model = await connectedModel(boardA, store);
  try {
    model.edit({
      ...model.draft,
      position: { choice: 'browser', share: false, latitude: '44.9778', longitude: '-93.265' },
    });
    // Another app changed the board first, so this save is refused.
    boardA.revision++;
    assert.equal(await settled(model, saveDraft(model, store)), 'conflict');
    assert.deepEqual(followedDevices(store), []);
    assert.equal(boardA.config.shareLocation, 0);
    assert.equal(update(model, store, fixAt(44.99, -93.265)), undefined);
  } finally {
    await model.adapter.disconnect();
  }
});

test('the old browser-wide choice applies to no board', async () => {
  const store = new MemoryStorage();
  // What a browser that chose "This browser" before the choice was per board still holds.
  store.setItem(PREFERENCES_KEY, JSON.stringify({ theme: 'day', positionMode: 'browser' }));
  assert.equal('positionMode' in readPreferences(store), false);
  assert.equal(readPreferences(store).theme, 'day');
  assert.deepEqual(followedDevices(store), []);

  const model = await connectedModel(quietBoard(BOARD_A), store);
  try {
    assert.equal(model.followsBrowser, false);
    assert.equal(model.draft.position!.choice, 'off');
    assert.equal(update(model, store, fixAt(44.9778, -93.265)), undefined);
  } finally {
    await model.adapter.disconnect();
  }
});

test('the local wipe removes which boards follow this browser', () => {
  const store = new MemoryStorage();
  setFollowsBrowser(store, BOARD_A, true);
  store.setItem('other-app', 'keep');
  clearLocalAppData(store);
  assert.deepEqual([...store.values.keys()], ['other-app']);
  assert.equal(followsBrowser(store, BOARD_A), false);
});

test('sharing turned off somewhere else stays off, and stops the following', async () => {
  const store = new MemoryStorage(),
    board = quietBoard(BOARD_A),
    model = await connectedModel(board, store);
  setFollowsBrowser(store, BOARD_A, true);
  // Just chosen, so the first position is what turns sharing on.
  assert.equal(stoppedElsewhere(model, store), false);
  assert.ok(update(model, store, fixAt(39.75, -104.98)));

  board.config = { ...board.config, shareLocation: 1, positionSource: 1 };
  await model.adapter.disconnect();
  const sharing = await connectedModel(board, store);
  assert.equal(stoppedElsewhere(sharing, store), false);
  await sharing.adapter.disconnect();

  // The phone app turns it off on the same board.
  board.config = { ...board.config, shareLocation: 0, positionSource: 0 };
  const later = await connectedModel(board, store);
  assert.equal(stoppedElsewhere(later, store), true);
  assert.equal(stoppedElsewhere(later, store), false, 'said once');
  assert.equal(followsBrowser(store, BOARD_A), false);
  assert.equal(update(later, store, fixAt(39.8, -104.9)), undefined);
  await later.adapter.disconnect();
});

test('a board followed since an older version counts as already sharing', async () => {
  const store = new MemoryStorage();
  store.setItem(FOLLOW_KEY, JSON.stringify([BOARD_A]));
  const model = await connectedModel(quietBoard(BOARD_A), store);
  assert.equal(stoppedElsewhere(model, store), true);
  await model.adapter.disconnect();
});
