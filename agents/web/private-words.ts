// What private messages say on screen. The mobile app uses this file too, so both read the same.
import type { ContactState, OpenedState } from '../../packages/agent-core/private-messages.ts';

/** Why a private message, or an open one from someone whose key is known, isn't shown. */
export const PRIVATE_NOTES: Record<Exclude<OpenedState, 'decrypted'> | 'open-rejected', string> = {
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
    'Sent without protection, so it could be from anyone. Hidden because you have their private message key.',
};
/** On a direct message that others could read. Never said of one that opened with a private key. */
export const NOT_PRIVATE = 'Not private';

export const waitingText = (name: string) =>
  `Waiting for ${name}'s key. ${name} needs to open an up-to-date Reaper Mesh app.`;
export const changedText = (name: string) =>
  `${name}'s key changed. They may have a new phone or browser, or someone else may be pretending to be them. Check with ${name} before you send anything.`;
export const heldText = (name: string) => `Not sent. ${name}'s key changed after you wrote this.`;

/** The line under a direct conversation's name. */
export function privateText(contact: Pick<ContactState, 'state' | 'verified'>) {
  switch (contact.state) {
    case 'changed':
      return 'Key changed. Check it before sending';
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
  "This app already has a different key for this radio. If you replace it, people who have your current key will see that it changed and must check it before they can write to you. Messages you can already read stay readable. Only do this with your own radio's key.";
export const ACCEPT_KEY_BODY = (name: string) =>
  `Only do this if ${name} told you they changed their phone, browser or app. ${name} stops showing as verified until you scan their code. Messages you wrote before are not sent until you choose.`;
export const mismatchBody = (name: string) =>
  `This code does not match the key you have for ${name}. If you scanned it from ${name}'s own screen, use the code's key. If it came any other way, keep the key you have.`;
