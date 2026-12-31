// The General page's draft of a device's settings: its sections, which of them differ from the
// device, the one configuration a save writes, and the steps left on a new device. No DOM, so tests
// can drive it.
import type { Connection } from '../../packages/agent-core/connection.ts';
import type { Config } from '../../packages/agent-core/sync.ts';
import { validDiscovery, type DiscoveryConfig } from '../../packages/protocol/discovery-config.ts';
import { coordinate, degrees } from '../../packages/protocol/position-config.ts';
import {
  roundPoint,
  type Point,
  type Precision,
} from '../../packages/protocol/private-location.ts';
import {
  validRadio,
  type RadioConfig,
  type RadioPreset,
} from '../../packages/protocol/radio-config.ts';
import { validScreen, type ScreenConfig } from '../../packages/protocol/screen-config.ts';

/** The General page's sections, in the order a new device is set up. */
export const SECTIONS = ['identity', 'radio', 'position', 'discovery', 'screen'] as const;
export type Section = (typeof SECTIONS)[number];
export const SECTION_LABELS: Readonly<Record<Section, string>> = {
  identity: 'Identity',
  radio: 'Radio',
  position: 'Position',
  discovery: 'Discovery',
  screen: 'Screen and light',
};

/** Off, a fixed point, or following this browser. The last is kept in the browser for each board (D49). */
export type PositionChoice = 'off' | 'fixed' | 'browser';
export type RadioDraft = Readonly<
  Pick<RadioConfig, 'mode' | 'level' | 'boost' | 'relay' | 'preset'>
>;
export type PositionDraft = Readonly<{
  choice: PositionChoice;
  share: boolean;
  /** Decimal degrees as typed, so a half-typed value is kept and checked on save. */
  latitude: string;
  longitude: string;
  /** How exact a position the radio announces is. Kept in this browser for each board (D83). */
  precision?: Precision;
}>;
/** A section the device doesn't report is absent, and a save leaves it alone. */
export type SettingsDraft = Readonly<{
  label: string;
  region: string;
  radio?: RadioDraft;
  position?: PositionDraft;
  discovery?: DiscoveryConfig;
  screen?: ScreenConfig;
  led?: boolean;
  /** Part of the Radio section. */
  otherNetworks?: boolean;
}>;

/** What can be written back. Sections the firmware can't accept are left out, which keeps them. */
export function writableConfig(connection: Connection): Config {
  const { region, label, radio, position, discovery, screen, repeater } = connection.sync.config!;
  return {
    region,
    label,
    ...(radio && !connection.radioBlockReason ? { radio } : {}),
    ...(position && connection.supportsPosition ? { position } : {}),
    ...(discovery && connection.supportsDiscovery ? { discovery } : {}),
    ...(screen && connection.supportsScreen ? { screen } : {}),
    ...(repeater !== undefined && connection.supportsRepeater ? { repeater } : {}),
  };
}

export function draftFrom(
  config: Config,
  followsBrowser: boolean,
  precision: Precision = 0,
): SettingsDraft {
  const { radio, position } = config;
  return {
    label: config.label,
    region: config.region,
    ...(radio
      ? {
          radio: {
            mode: radio.mode,
            level: radio.level,
            boost: radio.boost,
            relay: radio.relay,
            preset: radio.preset,
          },
        }
      : {}),
    ...(position
      ? {
          position: {
            choice: followsBrowser ? 'browser' : position.source === 1 ? 'fixed' : 'off',
            share: position.share,
            latitude: degrees(position.latitude, 90),
            longitude: degrees(position.longitude, 180),
            precision,
          },
        }
      : {}),
    ...(config.discovery ? { discovery: config.discovery } : {}),
    ...(config.screen ? { screen: config.screen } : {}),
    ...(config.led === undefined ? {} : { led: config.led }),
    ...(config.otherNetworks === undefined ? {} : { otherNetworks: config.otherNetworks }),
  };
}

/** The radio only runs in the US profile, so any other region turns it off in the same draft. */
export function normalizeDraft(draft: SettingsDraft): SettingsDraft {
  return draft.radio && draft.region !== 'US' && draft.radio.mode !== 'off'
    ? { ...draft, radio: { ...draft.radio, mode: 'off' } }
    : draft;
}

function sameCoordinate(a: string, b: string, limit: 90 | 180) {
  if (a === b) return true;
  try {
    return coordinate(a, limit) === coordinate(b, limit);
  } catch {
    return false;
  }
}

function positionChanged(draft: PositionDraft, saved: PositionDraft) {
  if (draft.choice !== saved.choice) return true;
  // Off shares nothing and clears the point, so the other fields don't count.
  if (draft.choice === 'off') return false;
  return (
    ((draft.choice === 'browser' || draft.share) &&
      (draft.precision ?? 0) !== (saved.precision ?? 0)) ||
    (draft.choice === 'fixed' && draft.share !== saved.share) ||
    !sameCoordinate(draft.latitude, saved.latitude, 90) ||
    !sameCoordinate(draft.longitude, saved.longitude, 180)
  );
}

/** The sections whose draft differs from what the device holds. A section missing from either is unchanged. */
export function changedSections(draft: SettingsDraft, saved: SettingsDraft): Section[] {
  const changed: Record<Section, boolean> = {
    identity: draft.label !== saved.label || draft.region !== saved.region,
    radio:
      (!!draft.radio &&
        !!saved.radio &&
        (draft.radio.mode !== saved.radio.mode ||
          draft.radio.level !== saved.radio.level ||
          draft.radio.boost !== saved.radio.boost ||
          draft.radio.preset !== saved.radio.preset ||
          draft.radio.relay !== saved.radio.relay)) ||
      (draft.otherNetworks ?? false) !== (saved.otherNetworks ?? false),
    position:
      !!draft.position && !!saved.position && positionChanged(draft.position, saved.position),
    discovery:
      !!draft.discovery &&
      !!saved.discovery &&
      (draft.discovery.beacon !== saved.discovery.beacon ||
        draft.discovery.respond !== saved.discovery.respond ||
        draft.discovery.interval !== saved.discovery.interval),
    screen:
      (!!draft.screen &&
        !!saved.screen &&
        (draft.screen.timeout !== saved.screen.timeout ||
          draft.screen.wake !== saved.screen.wake)) ||
      (draft.led ?? false) !== (saved.led ?? false),
  };
  return SECTIONS.filter(section => changed[section]);
}

/**
 * Carries unsaved edits over a change made elsewhere, such as a new channel: the edited sections
 * stay as drafted and the rest follow the device. Returns nothing when that change touched a
 * section being edited, because then one of the two would be lost without anyone choosing.
 */
export function rebaseDraft(
  draft: SettingsDraft,
  saved: SettingsDraft,
  latest: SettingsDraft,
): SettingsDraft | undefined {
  const mine = changedSections(draft, saved);
  const theirs = changedSections(latest, saved);
  if (mine.some(section => theirs.includes(section))) return undefined;
  const keep = (section: Section) => mine.includes(section);
  return {
    ...latest,
    ...(keep('identity') ? { label: draft.label, region: draft.region } : {}),
    ...(keep('radio') && draft.radio ? { radio: draft.radio } : {}),
    ...(keep('radio') && draft.otherNetworks !== undefined
      ? { otherNetworks: draft.otherNetworks }
      : {}),
    ...(keep('position') && draft.position ? { position: draft.position } : {}),
    ...(keep('discovery') && draft.discovery ? { discovery: draft.discovery } : {}),
    ...(keep('screen') && draft.screen ? { screen: draft.screen } : {}),
    ...(keep('screen') && draft.led !== undefined ? { led: draft.led } : {}),
  };
}

/** Why this draft can't be saved as it stands, in words for the person editing it. */
export function draftProblem(draft: SettingsDraft, maxLabelBytes: number): string | undefined {
  const bytes = new TextEncoder().encode(draft.label).length;
  if (bytes > maxLabelBytes)
    return `The device name is ${bytes} bytes. The most this device takes is ${maxLabelBytes}.`;
  if (draft.position && draft.position.choice !== 'off') {
    try {
      coordinate(draft.position.latitude, 90);
      coordinate(draft.position.longitude, 180);
    } catch (error) {
      return `Position: ${error instanceof Error ? error.message : String(error)}`;
    }
  }
  return undefined;
}

/** What a radio holds when it has no position. Turning sharing off leaves nothing on it to find. */
export const NO_POSITION = { source: 0, share: false, latitude: 90e7, longitude: 180e7 } as const;

/** The radio is only ever given what it may announce, so a rounded position is rounded before it. */
export const announced = (at: Point, precision: Precision) => {
  const { latitude, longitude } = roundPoint(at, precision);
  return {
    latitude: Math.round((latitude + 90) * 1e7),
    longitude: Math.round((longitude + 180) * 1e7),
  };
};
function placed(draft: PositionDraft) {
  const share = draft.choice === 'browser' || draft.share;
  const latitude = coordinate(draft.latitude, 90),
    longitude = coordinate(draft.longitude, 180);
  if (!share || !draft.precision) return { source: 1, share, latitude, longitude } as const;
  const at = { latitude: latitude / 1e7 - 90, longitude: longitude / 1e7 - 180 };
  return { source: 1, share, ...announced(at, draft.precision) } as const;
}

/**
 * The whole configuration one save writes: every drafted section over what the device can accept.
 * The channel table is edited on its own page and always comes from the device. Throws on a draft
 * the device would refuse.
 */
export function configFrom(
  draft: SettingsDraft,
  writable: Config,
  supports: Readonly<{
    boost: boolean;
    led: boolean;
    presets: boolean;
    otherNetworks?: boolean;
  }>,
): Config {
  const { region } = draft;
  let radio = writable.radio;
  if (radio && draft.radio)
    radio = {
      ...radio,
      ...draft.radio,
      boost: supports.boost && draft.radio.boost,
      preset: supports.presets ? draft.radio.preset : radio.preset,
    };
  if (radio && region !== 'US' && radio.mode !== 'off') radio = { ...radio, mode: 'off' };
  if (radio && !validRadio(radio, region)) throw new Error('These radio settings are not valid.');

  let position = writable.position;
  if (position && draft.position)
    position = draft.position.choice === 'off' ? NO_POSITION : placed(draft.position);

  const discovery = writable.discovery && draft.discovery ? draft.discovery : writable.discovery;
  if (discovery && !validDiscovery(discovery))
    throw new Error('These discovery settings are not valid.');
  const screen = writable.screen && draft.screen ? draft.screen : writable.screen;
  if (screen && !validScreen(screen)) throw new Error('These screen settings are not valid.');

  return {
    region,
    label: draft.label,
    ...(radio ? { radio } : {}),
    ...(position ? { position } : {}),
    ...(discovery ? { discovery } : {}),
    ...(screen ? { screen } : {}),
    ...(supports.led && draft.led !== undefined ? { led: draft.led } : {}),
    ...(supports.otherNetworks && draft.otherNetworks !== undefined
      ? { otherNetworks: draft.otherNetworks }
      : {}),
    // Its own page changes it. A repeater only works in the US region, and the device clears it too.
    ...(writable.repeater === undefined ? {} : { repeater: writable.repeater && region === 'US' }),
  };
}

// ---- Setting up a new device ----

export type SetupStepId = 'region' | 'mode' | 'network' | 'name';
export type SetupStep = Readonly<{
  id: SetupStepId;
  title: string;
  detail: string;
  done: boolean;
}>;
/** The radio network as the portal sees it: whether one was chosen, and its short name. */
export type NetworkChoice = Readonly<{ chosen: boolean; name: string }>;

const MODES = { off: 'Off', receive: 'Listen', mesh: 'Mesh' };

/**
 * A device with no region, a radio that isn't in Mesh, or no radio network can't take part in the
 * mesh yet. A network the device hasn't reported on doesn't count against it.
 */
export function needsSetup(config: Config | undefined, network?: NetworkChoice) {
  return (
    !!config?.radio &&
    (config.region === 'UNSET' ||
      (config.radio.mode !== 'mesh' && !config.repeater) ||
      network?.chosen === false)
  );
}

/**
 * The one thing to do next on a device that can't send yet, or nothing once it can. Listen is left
 * out, since someone who chose to only receive has nothing to finish.
 */
export function nextSetupStep(
  config: Config,
  network: NetworkChoice | undefined,
): { id: SetupStepId; next: string } | undefined {
  if (config.region === 'UNSET')
    return { id: 'region', next: 'Choose your region. The radio stays off until you do.' };
  if (network?.chosen === false)
    return {
      id: 'network',
      next: 'Choose who can hear your radio: a private team, or everyone. It sends nothing until you do.',
    };
  if (config.radio?.mode === 'off' && !config.repeater)
    return { id: 'mode', next: 'Turn the radio on by setting its mode to Mesh.' };
  return undefined;
}

/** The steps to a working mesh node, in the order they depend on each other. */
export function setupSteps(config: Config, network: NetworkChoice | undefined): SetupStep[] {
  const radio = config.radio;
  const steps: SetupStep[] = [
    {
      id: 'region',
      title: 'Region',
      done: config.region !== 'UNSET',
      detail:
        config.region === 'UNSET'
          ? 'Not set. The radio stays off until you choose one.'
          : config.region,
    },
  ];
  if (radio)
    steps.push({
      id: 'mode',
      title: 'Radio mode',
      done: radio.mode === 'mesh' || !!config.repeater,
      detail: config.repeater
        ? 'Repeater'
        : radio.mode === 'mesh'
          ? radio.relay
            ? 'Mesh, relaying for others'
            : 'Mesh'
          : radio.mode === 'receive'
            ? 'Listen: it receives but never sends. Choose Mesh to send and relay.'
            : 'Off. Choose Mesh to send and relay.',
    });
  if (network)
    steps.push({
      id: 'network',
      title: 'Radio network',
      done: network.chosen,
      detail: network.chosen ? network.name : 'Not chosen. The radio sends nothing until you do.',
    });
  steps.push({
    id: 'name',
    title: 'Device name',
    done: config.label !== '',
    detail: config.label || 'Not named. Others see only its ID.',
  });
  return steps;
}

/** What the range settings are called, everywhere they are shown. */
export const PRESET_LABELS: Readonly<Record<RadioPreset, string>> = {
  US915_LONG1: 'Long range',
  US915_LAB1: 'Fast',
};

/** What a change of range or Boost would do, said before it is saved. */
export function rangeWarnings(draft: SettingsDraft, saved: SettingsDraft): string[] {
  const { radio } = draft;
  if (!radio || !saved.radio) return [];
  const warnings: string[] = [];
  if (radio.preset !== saved.radio.preset)
    warnings.push(
      `Boards on ${PRESET_LABELS[saved.radio.preset]} will not hear this one after you save. Set every board in your group to ${PRESET_LABELS[radio.preset]}.`,
    );
  if (radio.boost && radio.preset === 'US915_LONG1')
    warnings.push(
      'Boost limits this board to sending 1% of the time. On Long range that is about one short message every 30 seconds, and long messages will not finish. Turn Boost off unless you need it.',
    );
  return warnings;
}

/** A one-line summary of the board's settings, for the Device list. */
export function settingsSummary(config: Config) {
  const parts = [config.region === 'UNSET' ? 'No region' : config.region];
  if (config.radio && config.repeater) parts.push('Repeater', PRESET_LABELS[config.radio.preset]);
  else if (config.radio) {
    parts.push(MODES[config.radio.mode]);
    if (config.radio.mode !== 'off') parts.push(PRESET_LABELS[config.radio.preset]);
    if (config.radio.mode === 'mesh' && config.radio.relay) parts.push('Relay');
  }
  return parts.join(' · ');
}

const SETUP_HIDDEN_KEY = 'reaper-mesh.setup-hidden.v1';
const SETUP_HIDDEN_LIMIT = 16;

/** Devices whose setup card the owner hid, for example one meant to stay in Listen. */
export function hiddenSetups(store: Pick<Storage, 'getItem'>): string[] {
  try {
    const saved: unknown = JSON.parse(store.getItem(SETUP_HIDDEN_KEY) ?? '[]');
    return Array.isArray(saved) ? saved.filter(item => typeof item === 'string') : [];
  } catch {
    return [];
  }
}
export function hideSetup(store: Pick<Storage, 'getItem' | 'setItem'>, device: string) {
  const devices = [...hiddenSetups(store).filter(item => item !== device), device];
  store.setItem(SETUP_HIDDEN_KEY, JSON.stringify(devices.slice(-SETUP_HIDDEN_LIMIT)));
}
