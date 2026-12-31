/**
 * Reactions to a message (D84). One is the content of a direct message or a private channel message, so
 * nobody else can see it. On Public it is as open as the message it is on:
 *
 *   open:  magic "RME" + version 6 | content
 *
 * or signed, in the format of channel-message.ts. A radio never passes either on to Meshtastic or MeshCore.
 *
 * A reaction is a number from a fixed list and not text. So each one has the same size, whichever it is and
 * also when it is taken back, and nobody can put words of their own on someone's message.
 */
import { CONTENT_HEADER_BYTES, REACTION_BYTES } from './content.ts';
import { joinBytes } from './private-message.ts';

/** Never renumber these. An app ignores a number that it doesn't know. */
export const REACTIONS = Object.freeze([
  { code: 1, emoji: '👍', name: 'Thumbs up' },
  { code: 2, emoji: '👎', name: 'Thumbs down' },
  { code: 3, emoji: '❤️', name: 'Heart' },
  { code: 4, emoji: '😂', name: 'Laugh' },
  { code: 5, emoji: '‼️', name: 'Important' },
  { code: 6, emoji: '❓', name: 'Question' },
] as const);
/** Takes a reaction back. */
export const NO_REACTION = 0;
export const reactionOf = (code: number) => REACTIONS.find(row => row.code === code);

export const OPEN_REACTION_MAGIC = new Uint8Array([0x52, 0x4d, 0x45, 0x06]);
const OPEN_BYTES = OPEN_REACTION_MAGIC.length + CONTENT_HEADER_BYTES + REACTION_BYTES;

export const openReactionFrame = (content: Uint8Array) => joinBytes(OPEN_REACTION_MAGIC, content);
export const isOpenReaction = (payloadHex: string | undefined) =>
  !!payloadHex?.startsWith('524d4506');
/** The content of an open reaction, or undefined for anything but an exact, whole one. */
export function parseOpenReaction(bytes: Uint8Array) {
  if (
    bytes.length !== OPEN_BYTES ||
    !OPEN_REACTION_MAGIC.every((value, index) => bytes[index] === value)
  )
    return undefined;
  return bytes.slice(OPEN_REACTION_MAGIC.length);
}
