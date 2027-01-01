// Where the user is in the app, kept so that a reload or reopening the app returns there.
export const PLACE_KEY = 'reaper-mesh.place.v1';

export const VIEWS = ['comms', 'map', 'nodes', 'device'] as const;
export const PAGES = [
  'home',
  'general',
  'network',
  'team-share',
  'channels',
  'channel',
  'channel-share',
  'channel-scan',
  'private',
  'private-key',
  'location',
  'bluetooth',
  'repeater',
  'update',
  'field-test',
  'diagnostics',
  'plugins',
  'storage',
  'app',
] as const;
export type View = (typeof VIEWS)[number];
export type Page = (typeof PAGES)[number];

/** A conversation on one device. Another device can have the same channel or contact. */
export type OpenConversation = {
  /** The source and device it belongs to, as messages-ui.ts scopes them. */
  scope: string;
  destination: string;
  channel: number;
  /** On a narrow screen, whether the thread is open rather than the list. */
  open: boolean;
};
export type Place = {
  view: View;
  /** The Device tab's page, which stays selected while another tab is showing. */
  page: Page;
  /** The channel the channel page is about. */
  channel?: number;
  conversation?: OpenConversation;
  /** In the app without a device. Only a reload keeps this; a new window starts at Connect. */
  browsing?: boolean;
};

/** These pages show a code that can hold a secret key, so they only open when asked for. */
const SECRET_PAGES: Partial<Record<Page, Page>> = {
  'channel-share': 'channel',
  'team-share': 'network',
  'private-key': 'private',
};

const isChannel = (value: unknown): value is number =>
  Number.isInteger(value) && (value as number) >= 0 && (value as number) <= 0xffffffff;
const isName = (value: unknown): value is string =>
  typeof value === 'string' && value.length > 0 && value.length <= 128;

/** A place worth returning to, or undefined. Damaged or unknown parts are left out. */
export function validPlace(saved: unknown): Place | undefined {
  if (!saved || typeof saved !== 'object') return undefined;
  const { view, page, channel, conversation, browsing } = saved as Record<string, unknown>;
  if (!VIEWS.includes(view as View)) return undefined;
  const place: Place = {
    view: view as View,
    page: PAGES.includes(page as Page) ? (page as Page) : 'home',
  };
  place.page = SECRET_PAGES[place.page] ?? place.page;
  if (place.page === 'channel') {
    if (isChannel(channel)) place.channel = channel;
    else place.page = 'channels';
  }
  const open = conversation as Partial<OpenConversation> | null | undefined;
  if (open && isName(open.scope) && isName(open.destination) && isChannel(open.channel))
    place.conversation = {
      scope: open.scope,
      destination: open.destination,
      channel: open.channel,
      open: open.open === true,
    };
  if (browsing === true) place.browsing = true;
  return place;
}

type Store = Pick<Storage, 'getItem' | 'setItem'>;
/**
 * Each browser tab keeps its own place for a reload. The tab that owns the saved history also keeps
 * it for the next window, which is what the desktop app finds when it is opened again.
 */
export class PlaceKeeper {
  #tab: Store;
  #shared: Store;
  #writable: () => boolean;
  #last = '';
  constructor(tab: Store, shared: Store, writable: () => boolean) {
    this.#tab = tab;
    this.#shared = shared;
    this.#writable = writable;
  }
  read(): Place | undefined {
    const here = this.#load(this.#tab);
    if (here) return here;
    const place = this.#load(this.#shared);
    delete place?.browsing;
    return place;
  }
  /** Cheap to call on every redraw: only a change is written. */
  save(place: Place) {
    const text = JSON.stringify(validPlace(place));
    if (text === this.#last) return;
    this.#last = text;
    try {
      this.#tab.setItem(PLACE_KEY, text);
      if (this.#writable()) this.#shared.setItem(PLACE_KEY, text);
    } catch {
      // Only means a reload starts at Comms.
    }
  }
  #load(store: Store) {
    try {
      return validPlace(JSON.parse(store.getItem(PLACE_KEY) ?? 'null'));
    } catch {
      return undefined;
    }
  }
}
