// What a signature says about who wrote a message (D79). The mobile app uses this file too.
import type { SignatureState } from '../../packages/agent-core/private-messages.ts';

/** The short label next to a message's time. */
export const SIGNATURE_LABELS: Record<Exclude<SignatureState, 'different' | 'locked'>, string> = {
  verified: 'Signed, verified',
  known: 'Signed',
  earlier: 'Signed with an old key',
  unknown: 'Signed, not checked yet',
  unsigned: 'Not signed',
};
/** The longer explanation, for someone who wonders what the label means. */
export const SIGNATURE_HELP: Record<Exclude<SignatureState, 'locked'>, string> = {
  verified: 'Written by the person whose code you scanned.',
  known: 'Signed with the key this app has for them. Scan their code to be sure it is theirs.',
  earlier: 'Signed with a key they used before the one you accepted.',
  unknown: "This app doesn't have their key yet, so it can't tell who wrote this.",
  different: "Signed with a key that isn't the one this app has for them.",
  unsigned: 'Nothing proves who wrote this.',
};
/** Said above a message that someone else may have written under a known name. */
export const notFromText = (name: string) =>
  `This may not be from ${name}. It isn't signed with the key you have for them. Check with ${name} another way.`;

export const SIGN_PUBLIC_TITLE = 'Sign what I send on Public';
export const SIGN_PUBLIC_HELP =
  'Lets people check that a message came from this radio. Anyone nearby can still read it. The signature is the same person’s every time, so it also lets a stranger tell that two messages are both yours. Signed messages don’t reach Meshtastic or MeshCore.';
/** Under the message box while it is on and the radio also uses the other networks. */
export const SIGNED_NOT_BRIDGED =
  'You sign what you send on Public, so it goes to Reaper Mesh radios only, not to Meshtastic or MeshCore. Strangers can read it.';
