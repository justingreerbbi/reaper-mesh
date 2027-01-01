// Which tab is showing, and which page of the Device tab.
import { app } from './app-state.ts';
import type { Page, View } from './place.ts';

export type { Page, View };

/** Where Back goes from each page. */
const PARENT: Partial<Record<Page, Page>> = {
  channel: 'channels',
  'channel-share': 'channel',
  'channel-scan': 'channels',
  'team-share': 'network',
  'private-key': 'private',
};

let page: Page = 'home';
/** The page was opened from Comms, so Back returns there, not up through the Device tab. */
let fromComms = false;
/** Back returns to the card whose Test or Check button opened the page. */
let fromNodes = false;
/** The page a link inside another page was followed from, so Back returns there. */
const cameFrom = new Map<Page, Page>();
/** Where Back goes from a page opened as a step of another, such as the scanner. */
let returnTo: Page | undefined;
const viewHooks: (() => void)[] = [];
const pageHooks: ((left: Page, entered: Page) => void)[] = [];
export const currentPage = () => page;
export const currentView = () => app.dataset.view as View;
export const isShowing = (target: Page) => currentView() === 'device' && page === target;
export function onViewChange(hook: () => void) {
  viewHooks.push(hook);
}
/** Runs when a Device page is left, including by changing tabs. Secrets get cleared here. */
export function onPageChange(hook: (left: Page, entered: Page) => void) {
  pageHooks.push(hook);
}

export function setView(view: View) {
  const previous = currentView();
  app.dataset.view = view;
  for (const button of document.querySelectorAll<HTMLElement>('.rail [data-view-target]')) {
    const active = button.dataset.viewTarget === view;
    button.classList.toggle('is-active', active);
    if (active) button.setAttribute('aria-current', 'page');
    else button.removeAttribute('aria-current');
  }
  // Leaving the Device tab counts as leaving its page, even though the page stays selected.
  if (previous === 'device' && view !== 'device') {
    // A page opened from Comms was part of what was being done there, so it isn't left on Device.
    const left = page;
    if (fromComms || fromNodes) showPage('home');
    fromComms = false;
    fromNodes = false;
    for (const hook of pageHooks) hook(left, page);
  }
  for (const hook of viewHooks) hook();
}

function showPage(target: Page) {
  page = target;
  for (const section of document.querySelectorAll<HTMLElement>('[data-page]'))
    section.hidden = section.dataset.page !== target;
}

/** Opens a Device page as a step of something started in Comms. */
export function openPageFromComms(target: Page) {
  openPage(target);
  fromComms = true;
}
/** Opens a Device page for one card in Nodes. */
export function openPageFromNodes(target: Page) {
  openPage(target);
  fromNodes = true;
}
export const openedFromComms = () => fromComms;
/** Opens a page as a step of the one showing, so Back returns there. */
export function openPageOver(target: Page) {
  const from = page;
  openPage(target);
  returnTo = from;
}

export function openPage(target: Page) {
  const left = page;
  fromComms = false;
  fromNodes = false;
  returnTo = undefined;
  if (left === 'home') cameFrom.delete(target);
  showPage(target);
  document.querySelector<HTMLElement>(`[data-page="${target}"] .page-body`)?.scrollTo({ top: 0 });
  if (currentView() !== 'device') setView('device');
  if (left === target) return;
  for (const hook of pageHooks) hook(left, target);
  // The control that was used is hidden now, which would leave a keyboard or screen reader nowhere.
  const title = document.querySelector<HTMLElement>(
    `[data-page="${target}"] h1, [data-page="${target}"] h2`,
  );
  if (!title) return;
  title.tabIndex = -1;
  title.focus({ preventScroll: true });
}

export function backPage() {
  if (fromNodes) {
    setView('nodes');
    return;
  }
  if (fromComms) {
    setView('comms');
    // Hidden behind an open conversation on a narrow screen, where this does nothing.
    document.getElementById('new-channel')?.focus();
    return;
  }
  openPage(returnTo ?? PARENT[page] ?? cameFrom.get(page) ?? 'home');
}

export function initNavigation() {
  for (const button of document.querySelectorAll<HTMLElement>('.rail [data-view-target]'))
    button.addEventListener('click', () => {
      const view = button.dataset.viewTarget as View;
      // Selecting the tab you're already on goes back to its start, like a phone's tab bar.
      if (view === currentView()) {
        if (view === 'device') openPage('home');
        if (view === 'comms') app.classList.remove('has-conversation');
        return;
      }
      setView(view);
    });
  for (const button of document.querySelectorAll<HTMLElement>('[data-page-target]'))
    button.addEventListener('click', () => {
      const target = button.dataset.pageTarget as Page;
      if (page !== 'home') cameFrom.set(target, page);
      openPage(target);
    });
  for (const button of document.querySelectorAll<HTMLElement>('[data-page-back]'))
    button.addEventListener('click', backPage);
  setView('comms');
}
