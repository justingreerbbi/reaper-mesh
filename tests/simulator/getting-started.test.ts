// The walkthrough's rules: it is offered once, never again after a skip, and ticks off what was done.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  beginGuide,
  guideCard,
  GuideWatch,
  openGuide,
  passPart,
  readGuide,
  type GuideRadio,
  type GuideState,
} from '../../agents/web/getting-started.ts';

/** Opens the app `times` times on one browser, as reloads or updates would. */
function browser(known = false) {
  let raw: string | undefined;
  const open = () =>
    openGuide(raw === undefined ? undefined : readGuide(JSON.parse(raw)), known, state => {
      raw = JSON.stringify(state);
    });
  return { open, put: (state: unknown) => (raw = JSON.stringify(state)) };
}

test('the welcome is offered on the first open only, even if it was never answered', () => {
  const app = browser();
  assert.equal(app.open().welcome, true);
  for (let i = 0; i < 3; i++) assert.equal(app.open().welcome, false);
  assert.equal(app.open().state.stage, 'offered');
});

test('a skip, a finish and a damaged answer all stay quiet', () => {
  for (const saved of [
    { stage: 'skipped' },
    { stage: 'done' },
    { stage: 'later-version' },
    'x',
    7,
  ]) {
    const app = browser();
    app.put(saved);
    const { state, welcome } = app.open();
    assert.equal(welcome, false);
    assert.equal(guideCard(state, FRESH, OPTIONS), undefined);
  }
});

test('someone who has used a radio here is counted as having skipped', () => {
  const app = browser(true);
  assert.deepEqual(app.open(), { state: { stage: 'skipped' }, welcome: false });
});

test('it is not shown when the answer could not be saved', () => {
  const { state, welcome } = openGuide(undefined, false, () => {
    throw new Error('full');
  });
  assert.equal(welcome, false);
  assert.equal(state.stage, 'skipped');
});

test('leaving partway comes back to the same step without a welcome', () => {
  const app = browser();
  app.open();
  app.put({ stage: 'active', radio: 'ready', passed: ['found', 'nonsense'], hello: true });
  const { state, welcome } = app.open();
  assert.equal(welcome, false);
  assert.deepEqual(state, { stage: 'active', radio: 'ready', passed: ['found'], hello: true });
});

const OPTIONS = { networkUnset: false, bluetooth: false };
const FRESH: GuideRadio = {
  region: 'UNSET',
  label: '',
  radio: { mode: 'off' },
  discovery: { respond: false },
};
const id = (state: GuideState, config: GuideRadio | undefined, options = OPTIONS) =>
  guideCard(state, config, options)?.id;

test('the steps follow what the radio still needs, in order', () => {
  let state = beginGuide();
  let config = FRESH;
  const unset = { ...OPTIONS, networkUnset: true };
  assert.equal(id(state, undefined), undefined, 'no radio, no card');
  assert.equal(id(state, config, unset), 'region');
  config = { ...config, region: 'EU' };
  assert.equal(id(state, config, unset), 'region-other');
  config = { ...config, region: 'US' };
  assert.equal(id(state, config, unset), 'name');
  assert.equal(id(passPart(state, 'name'), config, unset), 'network');
  config = { ...config, label: 'Sam' };
  assert.equal(id(state, config, unset), 'network');
  assert.equal(id(state, config), 'mode');
  config = { ...config, radio: { mode: 'mesh' } };
  assert.equal(id(state, config), 'found');
  assert.equal(id({ ...state, passed: ['found'] }, config), 'hello');
  config = { ...config, discovery: { respond: true } };
  assert.equal(id(state, config), 'hello');
  state = { ...state, hello: true };
  assert.equal(id(state, config), 'private');
  assert.equal(id({ ...state, private: true }, config), 'finished');
});

test('only Bluetooth is told to hold the button before changing the network', () => {
  const config = { ...FRESH, region: 'US', label: 'Sam' };
  const words = (bluetooth: boolean) =>
    guideCard(beginGuide(), config, { networkUnset: true, bluetooth })!.text;
  assert.match(words(true), /5 seconds/);
  assert.doesNotMatch(words(false), /5 seconds/);
});

const sent = (id: string, destination = 'broadcast', state = 'transmitted', channel = 0) => ({
  id,
  destination,
  channel,
  state,
});

test('a step ticks off when the radio has sent a new message, not an old or a waiting one', () => {
  const watch = new GuideWatch();
  const state = beginGuide();
  const old = [sent('a'), sent('b', 'node-1')];
  assert.equal(watch.look(state, 'me', old, [0, 5]), undefined, 'history is where it starts from');
  assert.equal(
    watch.look(state, 'me', [...old, sent('c', 'broadcast', 'queued')], [0, 5]),
    undefined,
  );
  assert.equal(
    watch.look(state, 'me', [...old, sent('c', 'broadcast', 'transmitted', 5)], [0, 5]),
    undefined,
    'another channel is not Public',
  );
  assert.deepEqual(watch.look(state, 'me', [...old, sent('d')], [0, 5]), { ...state, hello: true });
  assert.deepEqual(watch.look(state, 'me', [...old, sent('e', 'node-2')], [0, 5]), {
    ...state,
    private: true,
  });
  assert.deepEqual(watch.look(state, 'me', old, [0, 5, 6]), { ...state, private: true });
});

test('another radio starts from its own history', () => {
  const watch = new GuideWatch();
  watch.look(beginGuide(), 'me', [], [0]);
  assert.equal(watch.look(beginGuide(), 'other', [sent('z')], [0, 9]), undefined);
});
