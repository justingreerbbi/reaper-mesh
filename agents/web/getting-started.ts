// The getting started walkthrough (D88): what it says, when it is offered, and when a step is done.
// No DOM. The mobile app uses this file too, so both read the same and ask only once.

/** How far someone got. It is saved as `offered` before the welcome shows, so it can only show once. */
export type GuideState = Readonly<{
  stage: 'offered' | 'active' | 'done' | 'skipped';
  /** What they said about their radio. A board may still need Reaper Mesh put on it. */
  radio?: 'ready' | 'board';
  /** Optional parts of step 2 they chose to leave. */
  passed?: readonly GuidePart[];
  hello?: true;
  private?: true;
}>;
export type GuidePart = 'name' | 'found';

const STAGES = ['offered', 'active', 'done', 'skipped'];
const PARTS = ['name', 'found'];

/** What was saved, or undefined when nothing was. Damage counts as skipped, so it can't ask again. */
export function readGuide(raw: unknown): GuideState | undefined {
  if (raw === undefined || raw === null) return undefined;
  const { stage, radio, passed, hello, private: priv } = raw as Record<string, unknown>;
  if (!STAGES.includes(stage as string)) return { stage: 'skipped' };
  return {
    stage: stage as GuideState['stage'],
    ...(radio === 'ready' || radio === 'board' ? { radio } : {}),
    ...(Array.isArray(passed)
      ? { passed: passed.filter((part): part is GuidePart => PARTS.includes(part)) }
      : {}),
    ...(hello === true ? { hello } : {}),
    ...(priv === true ? { private: priv } : {}),
  };
}

/**
 * Decides on opening the app whether to show the welcome. `save` throws when it can't keep the
 * answer, and then nothing is shown, because it would come back every time. Someone who has used a
 * radio here already is not new.
 */
export function openGuide(
  saved: GuideState | undefined,
  known: boolean,
  save: (state: GuideState) => void,
): { state: GuideState; welcome: boolean } {
  if (saved) return { state: saved, welcome: false };
  const state: GuideState = { stage: known ? 'skipped' : 'offered' };
  try {
    save(state);
  } catch {
    return { state: { stage: 'skipped' }, welcome: false };
  }
  return { state, welcome: !known };
}

export const beginGuide = (): GuideState => ({ stage: 'active' });
export const passPart = (state: GuideState, part: GuidePart): GuideState => ({
  ...state,
  passed: [...new Set([...(state.passed ?? []), part])],
});

export const GUIDE_LINK = 'Getting started';
export const GUIDE_LINK_DETAIL = 'Four short steps, from connecting a radio to a private message.';
export const welcomeText = (here: string) => ({
  title: 'Message people without internet or cell service',
  body: `${here} talks to a small radio, and the radio talks to other people's radios. We can set yours up together and send a first message.`,
  start: 'Show me how',
  skip: 'Skip',
});
export const RADIO_QUESTION = {
  title: 'Do you have a radio?',
  ready: 'Yes, with Reaper Mesh on it',
  board: 'Yes, a new radio',
  none: 'Not yet, show me the demo',
};
export const INSTALL_TEXT = {
  title: 'Put Reaper Mesh on your radio',
  body: 'Screw on its antenna first. Then plug the radio into a computer with a USB data cable and open the installer in Chrome, Edge or Brave. It takes about a minute.',
  address: 'reapermesh.com/flash',
  done: "It's installed",
};
export const SKIP_LABEL = 'Skip walkthrough';

/** What a step asks the app to do. Each one is a button. */
export type GuideAction =
  | 'general'
  | 'pass-name'
  | 'network'
  | 'radio-on'
  | 'be-found'
  | 'stay-hidden'
  | 'public'
  | 'nodes'
  | 'channel'
  | 'later'
  | 'map'
  | 'location'
  | 'range'
  | 'finish';
export type GuideCard = Readonly<{
  /** Changes when the card does, so a screen reader is told once. */
  id: string;
  /** 1 to 4, or undefined on the last card. */
  step?: number;
  title: string;
  text: string;
  actions: readonly Readonly<{ id: GuideAction; label: string }>[];
}>;

/** What the connected radio reports, as far as the steps depend on it. */
export type GuideRadio = Readonly<{
  region: string;
  label: string;
  repeater?: boolean;
  radio?: Readonly<{ mode: string }>;
  discovery?: Readonly<{ respond: boolean }>;
}>;

export const CONNECT_STEP = {
  step: 1,
  title: 'Connect',
  bluetooth: 'Follow the steps to pair your radio over Bluetooth.',
  both: 'Plug your radio in with a USB cable, or follow the steps to pair it over Bluetooth.',
  usb: 'Plug your radio in with a USB cable, then choose Connect over USB.',
  none: "This browser can't connect to a radio. Use Chrome, Edge or Brave on a computer, or try the demo here.",
};
export const stepLabel = (step: number | undefined, title: string) =>
  step ? `Step ${step} of 4: ${title}` : title;

const card = (
  id: string,
  step: number | undefined,
  title: string,
  text: string,
  ...actions: [GuideAction, string][]
): GuideCard => ({
  id,
  ...(step ? { step } : {}),
  title,
  text,
  actions: actions.map(([action, label]) => ({ id: action, label })),
});

/**
 * The card to show over the app, or undefined when the walkthrough isn't running or has no radio to
 * work with. Anything the radio already has is passed over. `config` is only given while connected.
 */
export function guideCard(
  state: GuideState,
  config: GuideRadio | undefined,
  options: { networkUnset: boolean; bluetooth: boolean },
): GuideCard | undefined {
  // A repeater can't send the first message these steps lead to.
  if (state.stage !== 'active' || !config || config.repeater) return undefined;
  const passed = (part: GuidePart) => !!state.passed?.includes(part);
  const setup = (id: string, text: string, ...actions: [GuideAction, string][]) =>
    card(id, 2, 'Set up', text, ...actions);

  if (config.region === 'UNSET')
    return setup(
      'region',
      'Choose your region, and give your radio a name people will know. Then save.',
      ['general', 'Name and region'],
    );
  if (config.region !== 'US' && config.radio)
    return setup('region-other', 'Reaper Mesh can only send in the US region for now.', [
      'general',
      'Change region',
    ]);
  if (!config.label && !passed('name'))
    return setup(
      'name',
      'Give your radio a name, so people know a message is from you. Then save.',
      ['general', 'Name it'],
      ['pass-name', 'Not now'],
    );
  if (options.networkUnset)
    return setup(
      'network',
      'Choose who can hear your radio. Open mode reaches everyone nearby, and a team is only your group. You can change it later.' +
        (options.bluetooth
          ? " First hold the radio's main button for 5 seconds, which allows the change for 2 minutes."
          : ''),
      ['network', 'Choose'],
    );
  if (config.radio && config.radio.mode !== 'mesh')
    return setup('mode', 'Turn the radio on, so it can send and receive.', ['radio-on', 'Turn on']);
  if (config.discovery && !config.discovery.respond && !passed('found'))
    return setup(
      'found',
      'Let people nearby find you? Your radio then answers with its name when someone searches. You can change this later.',
      ['be-found', 'Let them find me'],
      ['stay-hidden', 'Stay hidden'],
    );
  if (!state.hello)
    return card(
      'hello',
      3,
      'Say hello',
      'Send a message on Public. Anyone nearby can read it, so keep it friendly and not private.',
      ['public', 'Open Public'],
    );
  if (!state.private)
    return card(
      'private',
      4,
      'Go private',
      'Write to one person, or make a private channel and show its code to your group.',
      ['nodes', 'Find a person'],
      ['channel', 'Make a channel'],
      ['later', 'Do this later'],
    );
  return card(
    'finished',
    undefined,
    "You're ready",
    'When you like: save a map before a trip, share where you are, or see how far you can reach.',
    ['finish', 'Done'],
    ['map', 'Map'],
    ['location', 'Share location'],
    ['range', 'Test range'],
  );
}

/** A sent message, as both apps keep them. */
type Sent = Readonly<{ id: string; destination: string; channel: number; state: string }>;
const LEFT_THE_RADIO = ['transmitted', 'acknowledged'];

/**
 * Notices a first message or a new private channel. What was there when it started watching this
 * radio doesn't count, so the steps can be done again by someone who has used the app for years.
 */
export class GuideWatch {
  #device: string | undefined;
  #before = new Set<string>();

  /** Returns the state to save, or undefined when nothing new happened. */
  look(
    state: GuideState,
    device: string,
    sent: readonly Sent[],
    channels: readonly number[],
  ): GuideState | undefined {
    if (state.stage !== 'active' || (state.hello && state.private)) return undefined;
    const gone = sent.filter(row => LEFT_THE_RADIO.includes(row.state));
    const hello = gone.filter(row => row.destination === 'broadcast' && row.channel === 0);
    const direct = gone.filter(
      row => row.destination !== 'broadcast' && row.destination !== device,
    );
    const seen = {
      hello: hello.map(row => `hello:${row.id}`),
      private: [
        ...direct.map(row => `direct:${row.id}`),
        ...channels.filter(id => id !== 0).map(id => `channel:${id}`),
      ],
    };
    if (this.#device !== device) {
      this.#device = device;
      this.#before = new Set([...seen.hello, ...seen.private]);
      return undefined;
    }
    const fresh = (keys: string[]) => keys.some(key => !this.#before.has(key));
    const next: GuideState = {
      ...state,
      ...(fresh(seen.hello) ? { hello: true as const } : {}),
      ...(fresh(seen.private) ? { private: true as const } : {}),
    };
    return next.hello === state.hello && next.private === state.private ? undefined : next;
  }
  /** Forgets what it saw, for starting the walkthrough again. */
  reset() {
    this.#device = undefined;
    this.#before.clear();
  }
}
