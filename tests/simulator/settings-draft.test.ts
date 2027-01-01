// The General page's draft: which sections are pending, what one save writes, and a new device's steps.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { saveOutcome, settleCommands } from '../../agents/web/config-save.ts';
import { ConfigModel } from '../../agents/web/model.ts';
import {
  changedSections,
  configFrom,
  draftFrom,
  draftProblem,
  hiddenSetups,
  hideSetup,
  needsSetup,
  nextSetupStep,
  normalizeDraft,
  rangeWarnings,
  settingsSummary,
  setupSteps,
  type SettingsDraft,
} from '../../agents/web/settings-draft.ts';
import type { Config } from '../../packages/agent-core/sync.ts';
import { SerialAdapter } from '../../packages/agent-core/serial.ts';
import { coordinate } from '../../packages/protocol/position-config.ts';
import { DEFAULT_CHANNEL_IDS, DEFAULT_CHANNELS } from '../../packages/protocol/radio-config.ts';
import { FieldDevice } from '../../packages/simulator/field-device.ts';

/** A freshly installed board: no region, radio off, everything else at its defaults. */
const FRESH: Config = {
  region: 'UNSET',
  label: '',
  radio: {
    mode: 'off',
    level: 'medium',
    boost: false,
    relay: false,
    channels: DEFAULT_CHANNELS,
    channelIds: DEFAULT_CHANNEL_IDS,
    preset: 'US915_LAB1',
  },
  position: { share: false, source: 0, latitude: 900000000, longitude: 1800000000 },
  discovery: { beacon: false, respond: false, interval: 300 },
  screen: { timeout: 60, wake: true },
  led: false,
};
const SUPPORTS = { boost: false, led: true, presets: true };

test('a draft loaded from the device has nothing pending, and names what is edited', () => {
  const saved = draftFrom(FRESH, false);
  assert.deepEqual(changedSections(saved, saved), []);
  assert.equal(saved.position?.choice, 'off');

  const draft: SettingsDraft = {
    ...saved,
    label: 'Ridge relay',
    discovery: { ...saved.discovery!, beacon: true },
    led: true,
  };
  assert.deepEqual(changedSections(draft, saved), ['identity', 'discovery', 'screen']);
  // Typing the same coordinate another way is not a change.
  const fixed = draftFrom({ ...FRESH, position: { ...FRESH.position!, source: 1 } }, false);
  assert.deepEqual(
    changedSections({ ...fixed, position: { ...fixed.position!, latitude: '0.0' } }, fixed),
    [],
  );
  assert.deepEqual(
    changedSections({ ...fixed, position: { ...fixed.position!, latitude: '1.5' } }, fixed),
    ['position'],
  );
  // With the position off, the point and sharing are not sent, so they are not pending either.
  assert.deepEqual(
    changedSections({ ...saved, position: { ...saved.position!, latitude: '12' } }, saved),
    [],
  );
  // A section the device doesn't report can't be pending.
  assert.deepEqual(changedSections({ region: 'UNSET', label: '' }, saved), []);
});

test('one save sets up a new device: region, mode, relay and name together', () => {
  const saved = draftFrom(FRESH, false);
  const draft = normalizeDraft({
    ...saved,
    region: 'US',
    label: 'Ridge relay',
    radio: { ...saved.radio!, mode: 'mesh', relay: true },
  });
  assert.deepEqual(changedSections(draft, saved), ['identity', 'radio']);
  const config = configFrom(draft, FRESH, SUPPORTS);
  assert.equal(config.region, 'US');
  assert.equal(config.label, 'Ridge relay');
  assert.equal(config.radio?.mode, 'mesh');
  assert.equal(config.radio?.relay, true);
  // The channel table is edited elsewhere and always comes from the device.
  assert.equal(config.radio?.channels, FRESH.radio!.channels);
  assert.deepEqual(config.discovery, FRESH.discovery);
  assert.deepEqual(config.position, FRESH.position);
});

test('any region but US turns the radio off in the same draft', () => {
  const mesh = draftFrom(
    { ...FRESH, region: 'US', radio: { ...FRESH.radio!, mode: 'mesh' } },
    false,
  );
  const draft = normalizeDraft({ ...mesh, region: 'EU' });
  assert.equal(draft.radio?.mode, 'off');
  assert.deepEqual(changedSections(draft, mesh), ['identity', 'radio']);
  // Even a draft that skipped that rule can't write a running radio outside the US.
  const config = configFrom({ ...mesh, region: 'UNSET' }, FRESH, SUPPORTS);
  assert.equal(config.radio?.mode, 'off');
});

test('a save writes only what the device accepts, and checks what was typed', () => {
  const saved = draftFrom(FRESH, false);
  const fixed: SettingsDraft = {
    ...saved,
    position: { choice: 'fixed', share: true, latitude: '44.9778', longitude: '-93.265' },
  };
  assert.deepEqual(configFrom(fixed, FRESH, SUPPORTS).position, {
    source: 1,
    share: true,
    latitude: coordinate('44.9778', 90),
    longitude: coordinate('-93.265', 180),
  });
  // Following this browser always shares: that is what it is for.
  const following: SettingsDraft = {
    ...fixed,
    position: { ...fixed.position!, choice: 'browser', share: false },
  };
  assert.equal(configFrom(following, FRESH, SUPPORTS).position?.share, true);
  // Off keeps the saved point and stops sharing it.
  const off: SettingsDraft = { ...fixed, position: { ...fixed.position!, choice: 'off' } };
  assert.deepEqual(configFrom(off, FRESH, SUPPORTS).position, FRESH.position);

  const bad: SettingsDraft = { ...fixed, position: { ...fixed.position!, latitude: '95' } };
  assert.match(draftProblem(bad, 64)!, /^Position: /);
  assert.throws(() => configFrom(bad, FRESH, SUPPORTS));
  assert.match(draftProblem({ ...saved, label: 'x'.repeat(65) }, 64)!, /65 bytes/);
  assert.equal(draftProblem(fixed, 64), undefined);

  // Firmware without a section, a light or boost leaves each one out or off.
  const { position: _position, ...noPosition } = FRESH;
  const partial = configFrom({ ...fixed, led: true }, noPosition, {
    boost: false,
    led: false,
    presets: false,
  });
  assert.equal(partial.position, undefined);
  assert.equal('led' in partial, false);
  const boosted = { ...saved, region: 'US', radio: { ...saved.radio!, boost: true } };
  assert.equal(configFrom(boosted, FRESH, SUPPORTS).radio?.boost, false);
  assert.equal(
    configFrom(boosted, FRESH, { boost: true, led: true, presets: true }).radio?.boost,
    true,
  );
});

test('a new device lists its setup steps in order until it is in Mesh', () => {
  assert.equal(needsSetup(FRESH), true);
  assert.deepEqual(
    setupSteps(FRESH, { chosen: false, name: 'Not chosen' }).map(step => [step.id, step.done]),
    [
      ['region', false],
      ['mode', false],
      ['network', false],
      ['name', false],
    ],
  );
  // Like a board set only to US and Listen: the region is done, the mode is what is left.
  const listening: Config = { ...FRESH, region: 'US', radio: { ...FRESH.radio!, mode: 'receive' } };
  assert.equal(needsSetup(listening), true);
  const steps = setupSteps(listening, { chosen: true, name: 'Open' });
  assert.deepEqual(
    steps.map(step => step.done),
    [true, false, true, false],
  );
  assert.match(steps[1].detail, /Listen/);
  assert.equal(settingsSummary(listening), 'US · Listen · Fast');

  const relay: Config = {
    ...listening,
    label: 'Ridge relay',
    radio: { ...FRESH.radio!, mode: 'mesh', relay: true },
  };
  assert.equal(needsSetup(relay), false);
  assert.equal(settingsSummary(relay), 'US · Mesh · Fast · Relay');
  // Firmware with no radio network leaves that step out, and one with no radio has nothing to set up.
  assert.deepEqual(
    setupSteps(FRESH, undefined).map(step => step.id),
    ['region', 'mode', 'name'],
  );
  assert.equal(needsSetup({ region: 'UNSET', label: '' }), false);
  // Without a radio network the board can't send, whatever else is set.
  assert.equal(needsSetup(relay, { chosen: false, name: 'Not chosen' }), true);
  assert.equal(needsSetup(relay, { chosen: true, name: 'Open' }), false);
});

test('the next setup step is the first thing that keeps the device from sending', () => {
  const chosen = { chosen: true, name: 'Open' },
    unset = { chosen: false, name: 'Not chosen' };
  const us: Config = { ...FRESH, region: 'US' };
  assert.equal(nextSetupStep(FRESH, unset)?.id, 'region');
  assert.equal(nextSetupStep(us, unset)?.id, 'network');
  assert.equal(nextSetupStep(us, chosen)?.id, 'mode');
  for (const mode of ['mesh', 'receive'] as const)
    assert.equal(nextSetupStep({ ...us, radio: { ...us.radio!, mode } }, chosen), undefined);
  assert.equal(nextSetupStep({ ...us, radio: undefined }, undefined), undefined);
});

test('a hidden setup card stays hidden for that device only', () => {
  const values = new Map<string, string>();
  const store = {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => void values.set(key, value),
  };
  assert.deepEqual(hiddenSetups(store), []);
  hideSetup(store, 'node-1');
  hideSetup(store, 'node-1');
  assert.deepEqual(hiddenSetups(store), ['node-1']);
  for (let i = 2; i <= 20; i++) hideSetup(store, `node-${i}`);
  assert.equal(hiddenSetups(store).length, 16);
  assert.ok([...values.keys()].every(key => key.startsWith('reaper-mesh.')));
  values.set([...values.keys()][0], 'not json');
  assert.deepEqual(hiddenSetups(store), []);
});

async function connectedModel(device: FieldDevice) {
  const model = new ConfigModel(new SerialAdapter());
  await model.adapter.connect(device.createPort(), 'link-1');
  const { connection } = model.adapter;
  for (let i = 0; i < 100 && connection.sync.state !== 'ready'; i++)
    await new Promise(resolve => setTimeout(resolve, 5));
  assert.equal(connection.sync.state, 'ready');
  model.refresh();
  return model;
}

/** Runs the app's settling pass until the save's outcome is known, as the render loop does. */
async function outcome(model: ConfigModel, id: string) {
  let result: string | undefined;
  void saveOutcome(id).then(value => (result = value));
  for (let i = 0; i < 400 && !result; i++) {
    settleCommands(model, model.adapter.connection.sync.state === 'ready', () => {});
    await new Promise(resolve => setTimeout(resolve, 5));
  }
  return result;
}

test('the model saves every edited section in one revision, and reloads from the device', async () => {
  const device = new FieldDevice({ pace: 0, scenario: false });
  const model = await connectedModel(device);
  const { connection } = model.adapter;
  try {
    const before = connection.sync.config!;
    const revision = connection.sync.revision;
    assert.deepEqual(model.changed, []);
    assert.equal(model.dirty, false);

    model.edit({
      ...model.draft,
      label: 'Ridge relay',
      radio: { ...model.draft.radio!, level: 'high', relay: !before.radio!.relay },
      position: { choice: 'fixed', share: true, latitude: '44.9778', longitude: '-93.265' },
      discovery: { beacon: true, respond: true, interval: 900 },
      screen: { timeout: 300, wake: false },
    });
    assert.deepEqual(model.changed, ['identity', 'radio', 'position', 'discovery', 'screen']);

    assert.equal(await outcome(model, model.save()), 'committed');
    for (let i = 0; i < 100 && connection.sync.revision === revision; i++)
      await new Promise(resolve => setTimeout(resolve, 5));
    assert.equal(connection.sync.revision, revision + 1);
    const after = connection.sync.config!;
    assert.equal(after.label, 'Ridge relay');
    assert.equal(after.radio!.level, 'high');
    assert.equal(after.radio!.relay, !before.radio!.relay);
    assert.deepEqual(after.radio!.channels, before.radio!.channels);
    assert.deepEqual(after.position, {
      source: 1,
      share: true,
      latitude: coordinate('44.9778', 90),
      longitude: coordinate('-93.265', 180),
    });
    assert.deepEqual(after.discovery, { beacon: true, respond: true, interval: 900 });
    assert.deepEqual(after.screen, { timeout: 300, wake: false });

    model.refresh();
    assert.deepEqual(model.changed, []);
    assert.equal(model.draft.label, 'Ridge relay');

    // Putting a value back by hand leaves nothing to save.
    model.edit({ ...model.draft, label: 'Other' });
    assert.equal(model.dirty, true);
    model.edit({ ...model.draft, label: 'Ridge relay' });
    assert.equal(model.dirty, false);
    assert.throws(() => model.save(), /no configuration changes/);
  } finally {
    await model.adapter.disconnect();
  }
});

test('unsaved edits carry over a change made on another page, but not one to the same section', async () => {
  const device = new FieldDevice({ pace: 0, scenario: false });
  const model = await connectedModel(device);
  const { connection } = model.adapter;
  const settled = async (id: string) => {
    const revision = connection.sync.revision;
    assert.equal(await outcome(model, id), 'committed');
    for (let i = 0; i < 100 && (model.pending || connection.sync.revision === revision); i++)
      await new Promise(resolve => setTimeout(resolve, 5));
    model.refresh();
  };
  try {
    const before = connection.sync.config!;
    model.edit({ ...model.draft, radio: { ...model.draft.radio!, level: 'high' } });

    // Another page saves the discovery settings while the radio edit waits.
    const discovery = { beacon: !before.discovery!.beacon, respond: true, interval: 3600 };
    await settled(model.adapter.configure({ ...before, discovery }));
    assert.equal(model.stale, false);
    assert.deepEqual(model.changed, ['radio']);
    assert.deepEqual(model.draft.discovery, discovery);
    assert.equal(model.draft.radio!.level, 'high');

    // The waiting edit then saves on top of that change, and keeps it.
    await settled(model.save());
    assert.equal(connection.sync.config!.radio!.level, 'high');
    assert.deepEqual(connection.sync.config!.discovery, discovery);

    // A change to the section being edited is a real conflict: nothing is chosen silently.
    model.edit({ ...model.draft, label: 'Mine' });
    await settled(model.adapter.configure({ ...connection.sync.config!, label: 'Theirs' }));
    assert.equal(model.stale, true);
    assert.equal(model.draft.label, 'Mine');
    assert.throws(() => model.save(), /load its latest/);
    model.reset();
    assert.equal(model.draft.label, 'Theirs');
  } finally {
    await model.adapter.disconnect();
  }
});

test('the range setting is one choice in the radio section, with its effect said first', () => {
  const saved = draftFrom({ ...FRESH, region: 'US' }, false);
  const draft: SettingsDraft = { ...saved, radio: { ...saved.radio!, preset: 'US915_LONG1' } };
  assert.deepEqual(changedSections(draft, saved), ['radio']);
  assert.equal(configFrom(draft, FRESH, SUPPORTS).radio!.preset, 'US915_LONG1');
  // Older firmware has one setting, so it is left as the board reported it.
  assert.equal(
    configFrom(draft, FRESH, { ...SUPPORTS, presets: false }).radio!.preset,
    'US915_LAB1',
  );
  assert.deepEqual(rangeWarnings(saved, saved), []);
  assert.match(rangeWarnings(draft, saved).join(), /Radios on Fast will not hear this one/);
  const boosted = { ...draft, radio: { ...draft.radio!, boost: true } };
  assert.equal(rangeWarnings(boosted, saved).length, 2);
  assert.match(rangeWarnings(boosted, boosted).join(), /^Boost limits/);
});
