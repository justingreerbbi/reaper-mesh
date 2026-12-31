// What private messages say on screen. The mobile app uses this file too, so both read the same.
import type { ContactState, OpenedState } from '../../packages/agent-core/private-messages.ts';

/** Why a direct message isn't shown. One that isn't private never is. */
export const PRIVATE_NOTES: Record<
  Exclude<OpenedState, 'decrypted' | 'control'> | 'open-rejected',
  string
> = {
  locked: 'Private message. Unlock the app to read it.',
  unsettled: 'Private message. Set up private messages to read it.',
  unsaved: "Private message. It can't be shown until this app can save again.",
  'sender-unknown': 'Private message. It opens once their key arrives.',
  'changed-key': 'Private message locked with a key you have not accepted. Not shown.',
  'other-key': "Private message for a key this app doesn't have. It can't be read here.",
  invalid: 'Private message that failed its security check. Not shown.',
  replay: 'Duplicate of an earlier private message. Not shown.',
  unsupported: "In a format this app doesn't support. Not shown.",
  'open-rejected':
    'Not sent as a private message, so anyone could have read or written it. Not shown.',
};

/** What a message is waiting for. `asked` is when the last key request went out, in words. */
export function waitingText(name: string, asked?: string, asking = true) {
  const last = asked
    ? asking
      ? ` Last asked: ${asked}.`
      : ` Last asked: ${asked}. This app won't ask by itself again.`
    : '';
  return `Waiting for ${name}'s key. ${name} needs Reaper Mesh open and connected to their radio. Your message sends by itself when the key arrives.${last}`;
}
/** Someone uses a different key as this person. Nothing is blocked, and nothing goes to that key. */
export const newKeyText = (name: string, verified: boolean) =>
  `Someone is using a new key as ${name}. They may have a new phone or browser, or someone else may be pretending to be them. Your messages still go only to the key you know. ` +
  (verified
    ? `To change it, scan ${name}'s code.`
    : `Check with ${name} before you use the new one.`);
export const heldText = (name: string) =>
  `Not sent. You changed ${name}'s key after you wrote this.`;

/** The line under a direct conversation's name. */
export function privateText(contact: Pick<ContactState, 'state' | 'verified'>) {
  switch (contact.state) {
    case 'locked':
    case 'unsettled':
      return 'Private messages need setting up';
    default:
      return contact.verified ? 'Private, verified' : 'Private';
  }
}
/** What a sent private message says, once it is known how far it got. */
export const RESULT_TEXT = {
  radio: 'Reached their radio',
  delivered: 'Delivered',
  unreadable: (name: string) => `${name}'s app couldn't read this`,
};

export const SETUP_TITLE = 'Do you use this radio with another phone or browser?';
export const SETUP_BODY =
  'Private messages are locked with a key kept in each app. If another app already has a key for this radio, copy it here, or people will see your key change.';
export const COPY_WARNING =
  'Anyone who sees this code can read your private messages and write as you. Only show it to your own phone or browser, and never photograph or share it.';
export const REPLACE_KEY_BODY =
  "This app already has a different key for this radio. If you replace it, people who have your current key will see a notice, and you can't read what they send until they accept the new key. Messages you can already read stay readable. Only do this with your own radio's key.";
export const ACCEPT_KEY_BODY = (name: string) =>
  `Only do this if ${name} told you they changed their phone, browser or app. Messages you wrote before are not sent until you choose.`;
export const mismatchBody = (name: string) =>
  `This code does not match the key you have for ${name}. If you scanned it from ${name}'s own screen, use the code's key. If it came any other way, keep the key you have.`;
