/**
 * Public is open for everyone and is never encrypted (D72). Direct messages, which travel on Public's
 * channel, have keys of their own (D73). The mobile app uses this file too.
 */
export const PUBLIC_CODE_REASON =
  "This code is a key for Public, which is open to everyone and can't be encrypted. For a private group, make a new channel.";

/** Whether this is Public itself, not a direct message sent over it. */
export const isPublic = (destination: string | undefined, channel: number) =>
  channel === 0 && (destination ?? 'broadcast') === 'broadcast';
