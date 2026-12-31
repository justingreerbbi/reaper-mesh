// What the route of a private message says on screen (D86). The mobile app uses this file too, so
// both read the same.
export const ROUTES_TITLE = 'Show the route of my private messages';
export const ROUTES_HELP =
  "See which radios pass your message on, starting with the next one you send. Every radio on the way, and theirs, needs firmware 0.17.0 or newer, or your private messages won't get through. No names are sent, only marks that change with every message. On an open radio network, someone who already knows a radio could tell that it passed on a private message. It never says who wrote or got it, but with only a few radios around, that could help someone guess.";
export const ROUTES_OLD_RADIO = 'Your radio needs newer firmware for this.';
/** A message that asked, and no answer came back along a route. It says nothing about delivery. */
export const ROUTE_UNKNOWN = "The route of this message isn't known.";
/** The way a message went, from this radio to `to`. A radio with no name here is undefined. */
export const routeLine = (names: readonly (string | undefined)[], to: string) =>
  ['You', ...names.map(name => name ?? "a radio you haven't met"), to].join(' → ');
