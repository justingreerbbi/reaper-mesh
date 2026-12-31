// Saving map areas for later, the list of them, and switching to them when there's no internet.
import { onLocalAppStop } from './access-ui.ts';
import { preferences, recovery, render } from './app-state.ts';
import { element, text } from './dom.ts';
import { formatDistance } from './geo.ts';
import type { FieldMap } from './map.ts';
import { BASEMAPS } from './map.ts';
import { currentView, setView } from './nav.ts';
import { OfflineDownloads, sampleArea } from './offline-download.ts';
import {
  areaProgress,
  areaState,
  areaTotal,
  bestDetail,
  nextAreaName,
  countTiles,
  DETAILS,
  estimateBytes,
  formatBytes,
  formatCount,
  KINDS,
  normalizeBounds,
  offlineWords,
  planProblem,
  savedIsLight,
  savedToShow,
  SOURCES,
  WORDS,
  type Bounds,
  type Detail,
  type MapKind,
  type Plan,
} from './offline-maps.ts';
import { OfflineStore, type SavedArea } from './offline-store.ts';
import { confirmSheet, icon } from './ui.ts';

const SETTLE_MS = 500;
const PROBE_MS = 15_000;
const PROBE_TIMEOUT_MS = 6000;
/** The saved map closest to each choice in Map layers, offered first. */
const SAVED_KIND: Record<string, MapKind> = { dark: 'streets', topo: 'topo', imagery: 'imagery' };

let map: FieldMap;
let leavePopover: () => void = () => {};
const store = new OfflineStore();
const downloads = new OfflineDownloads(store, { changed: () => renderList() });

// What the map shows.

let internet = navigator.onLine;
/** One saved area shown on purpose while there is internet, to check it. */
let preview: SavedArea | undefined;
let probing = false;

/** Asks for one small tile of the map that's already in use, so no other service hears of it. */
function probe() {
  if (probing) return;
  probing = true;
  const image = new Image();
  const settle = (reached: boolean) => {
    if (!probing) return;
    probing = false;
    clearTimeout(timer);
    image.onload = image.onerror = null;
    if (reached !== internet) {
      internet = reached;
      if (reached && recovery.writable) void downloads.resumeLost();
      render();
    }
  };
  const timer = setTimeout(() => settle(false), PROBE_TIMEOUT_MS);
  image.onload = () => settle(true);
  image.onerror = () => settle(false);
  const { tiles } = BASEMAPS[0];
  image.src = `${tiles.replace('{z}/{y}/{x}', '0/0/0')}?check=${Date.now()}`;
}

/** Runs with the app's render loop, so it only touches the page when something changed. */
export function renderOffline() {
  if (preview && !downloads.areas.includes(preview)) preview = undefined;
  const { basemap } = preferences;
  const day = preferences.theme === 'day';
  const view = normalizeBounds(map.bounds());
  const shown = preview
    ? savedToShow(preview.maps, basemap, preview.bounds)
    : internet
      ? []
      : savedToShow(downloads.maps, basemap, view);
  const kind = shown[0]?.kind;
  map.setSaved(store, shown, day, preferences.units === 'imperial');
  map.setAreas(!internet || preview || panelOpen() || listOpen() ? downloads.areas : []);
  const status = element('offline-status');
  status.hidden = internet && !preview;
  // These say more than that nobody is on the map yet.
  if (!status.hidden || panelOpen()) element('map-empty').hidden = true;
  if (!status.hidden)
    setText(
      'offline-status-text',
      preview
        ? kind
          ? `Your saved ${SOURCES[kind].label} map of ${preview.name}.`
          : `Nothing is saved for ${preview.name} yet.`
        : offlineWords(kind, basemap, downloads.maps.some(row => row.done > 0)), // prettier-ignore
    );
  element('offline-status-close').hidden = !preview;
  return kind && (savedIsLight(kind, day) ? 'topo' : 'dark');
}
function setText(id: string, value: string) {
  if (element(id).textContent !== value) text(id, value);
}
export function endPreview() {
  preview = undefined;
}

// Choosing an area.

const panelOpen = () => !element('map-download-panel').hidden;
let kinds: MapKind[] = [];
let detail: Detail = 'high';
/** Set once the person chooses, so nothing is changed for them after that. */
let choseKinds = false;
let choseDetail = false;
let area: Bounds = [0, 0, 0, 0];
let plans: Plan[] = [];
let note = '';
let planFailure = '';
let starting = false;
let sampling: AbortController | undefined;
let settleTimer: ReturnType<typeof setTimeout> | undefined;

function openPanel() {
  leavePopover();
  endPreview();
  kinds = [SAVED_KIND[preferences.basemap] ?? 'streets'];
  choseKinds = choseDetail = false;
  note = '';
  element('map-download-panel').hidden = false;
  replan();
  render();
}
function closePanel() {
  element('map-download-panel').hidden = true;
  sampling?.abort();
  clearTimeout(settleTimer);
  render();
}

/** Counts at once, then asks for a few tiles when the map has come to rest. */
function replan() {
  if (!panelOpen()) return;
  sampling?.abort();
  clearTimeout(settleTimer);
  area = normalizeBounds(map.bounds());
  if (!choseDetail) detail = bestDetail(kinds, area);
  planFailure = '';
  plans = kinds.map(kind => {
    const maxZoom = SOURCES[kind].zoom[detail];
    return { kind, maxZoom, tiles: countTiles(area, maxZoom) };
  });
  renderPanel();
  if (!planProblem(plans)) settleTimer = setTimeout(() => void measure(), SETTLE_MS);
}
async function measure() {
  sampling = new AbortController();
  const { signal } = sampling;
  try {
    for (const plan of plans) {
      const { samples, covered } = await sampleArea(
        plan.kind,
        area,
        plan.maxZoom,
        (url, init) => fetch(url, init),
        signal,
      );
      if (signal.aborted) return;
      plan.covered = covered;
      plan.bytes = estimateBytes(plan.kind, area, plan.maxZoom, samples);
    }
    if (!choseKinds && plans.some(plan => !plan.covered)) {
      const { label } = SOURCES[plans[0].kind];
      note = `${label} only covers the United States, so this saves Streets.`;
      kinds = ['streets'];
      return replan();
    }
    // The first choice can still be too many megabytes, as in a big city.
    if (!choseDetail && detail !== 'low' && planProblem(plans)) {
      choseDetail = true;
      detail = detail === 'high' ? 'medium' : 'low';
      return replan();
    }
  } catch {
    if (signal.aborted) return;
    planFailure = navigator.onLine ? WORDS.server : WORDS.offline;
  }
  renderPanel();
}

function renderPanel() {
  for (const button of element('download-kinds').querySelectorAll('button')) {
    const on = kinds.includes(button.dataset.kind as MapKind);
    button.classList.toggle('is-active', on);
    button.setAttribute('aria-pressed', String(on));
  }
  for (const button of element('download-detail').querySelectorAll('button')) {
    const on = button.dataset.detail === detail;
    button.classList.toggle('is-active', on);
    button.setAttribute('aria-checked', String(on));
  }
  const problem = recovery.writable
    ? downloads.problem || planFailure || planProblem(plans)
    : 'Reaper Mesh is open in another tab. Download maps there, or close it and reload this page.';
  const measured = plans.length > 0 && plans.every(plan => plan.bytes !== undefined);
  const tiles = plans.reduce((sum, plan) => sum + plan.tiles, 0);
  const bytes = plans.reduce((sum, plan) => sum + (plan.bytes ?? 0), 0);
  text(
    'download-size',
    problem ??
      `${formatCount(tiles)} tiles · ${measured ? `about ${formatBytes(bytes)}` : 'working out the size'}`,
  );
  element('download-size').classList.toggle('is-problem', !!problem);
  setText('download-note', note);
  element('download-note').hidden = !note;
  const start = element<HTMLButtonElement>('download-start');
  start.disabled = !!problem || !measured || starting;
  start.textContent = starting ? 'Starting…' : 'Download';
}

async function startDownload() {
  const bytes = plans.reduce((sum, plan) => sum + (plan.bytes ?? 0), 0);
  starting = true;
  renderPanel();
  try {
    // Asks the browser not to clear them. Without it they're saved all the same.
    await navigator.storage?.persist?.().catch(() => false);
    const room = await navigator.storage?.estimate?.().catch(() => undefined);
    const free = room?.quota === undefined ? Infinity : room.quota - (room.usage ?? 0);
    if (free < bytes) {
      planFailure = `This browser only has room for about ${formatBytes(Math.max(0, free))} more. Choose a smaller area, or delete a saved one.`;
      return;
    }
    await downloads.add({
      name: nextAreaName(downloads.areas),
      bounds: area,
      maps: plans.map(({ kind, maxZoom }) => ({ kind, maxZoom })),
    });
    closePanel();
    void openList();
  } catch {
    planFailure = navigator.onLine ? WORDS.server : WORDS.offline;
  } finally {
    starting = false;
    renderPanel();
  }
}
// The list of saved areas.

const list = () => element<HTMLDialogElement>('saved-areas');
const listOpen = () => list().open;
let renaming = '';

async function openList() {
  leavePopover();
  renaming = '';
  if (!recovery.writable) await downloads.load();
  renderList();
  if (!listOpen()) list().showModal();
  const kept = (await navigator.storage?.persisted?.().catch(() => false)) ?? false;
  element('saved-areas-note').hidden = kept || !downloads.areas.length;
}

function action(name: string, label: string, run: () => void) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'round compact';
  button.title = label;
  button.setAttribute('aria-label', label);
  button.append(icon(name));
  button.addEventListener('click', run);
  return button;
}

function buildRow(area: SavedArea) {
  const row = document.createElement('div');
  row.className = 'saved-area';
  const words = document.createElement('div');
  words.className = 'panel-text';
  const state = areaState(area);
  if (renaming === area.id) {
    const form = document.createElement('form');
    form.className = 'saved-area-rename';
    const input = document.createElement('input');
    input.value = area.name;
    input.maxLength = 48;
    input.setAttribute('aria-label', 'Area name');
    const save = document.createElement('button');
    save.className = 'primary compact';
    save.textContent = 'Save';
    form.append(input, save);
    form.addEventListener('submit', event => {
      event.preventDefault();
      renaming = '';
      void downloads.rename(area, input.value).catch(() => renderList());
    });
    row.append(form);
    queueMicrotask(() => input.select());
    return row;
  }
  const name = document.createElement('strong');
  name.textContent = area.name;
  const about = document.createElement('small');
  about.className = 'muted';
  const [west, south, east, north] = area.bounds;
  const wide = map.map.distance([(south + north) / 2, west], [(south + north) / 2, east]);
  about.textContent = `${area.maps.map(m => SOURCES[m.kind].label).join(', ')} · ${formatDistance(wide, preferences.units)} wide`;
  const progress = document.createElement('small');
  progress.className = 'muted saved-area-progress';
  words.append(name, about, progress);
  if (state !== 'done') {
    const bar = document.createElement('progress');
    bar.setAttribute('aria-label', `Download of ${area.name}`);
    words.append(bar);
  }
  const problem = area.maps.find(m => m.problem)?.problem;
  if (problem) {
    const why = document.createElement('small');
    why.className = 'saved-area-problem';
    why.setAttribute('role', 'alert');
    why.textContent = problem;
    words.append(why);
  }
  const buttons = document.createElement('div');
  buttons.className = 'saved-area-actions';
  const attempt = (work: Promise<void>) => void work.catch(() => renderList());
  if (recovery.writable) {
    if (state === 'active')
      buttons.append(action('pause', 'Pause', () => attempt(downloads.pause(area))));
    if (state === 'paused')
      buttons.append(action('play', 'Resume', () => attempt(downloads.resume(area))));
    if (area.maps.some(m => m.state === 'failed' && !m.final))
      buttons.append(action('refresh', 'Retry', () => attempt(downloads.resume(area))));
  }
  buttons.append(action('map-pinned', `Show ${area.name} on the map`, () => showArea(area)));
  if (recovery.writable)
    buttons.append(
      action('pencil', `Rename ${area.name}`, () => {
        renaming = area.id;
        renderList();
      }),
      action(
        'trash-2',
        state === 'done' ? `Delete ${area.name}` : 'Cancel and delete',
        () => void removeArea(area),
      ),
    );
  row.append(words, buttons);
  return row;
}

/** Rows are only rebuilt when their buttons or words change, so a click or focus isn't lost. */
function renderList() {
  if (!list().isConnected) return;
  const rows = element('saved-area-list');
  const wanted = downloads.areas.map(area => {
    const signature = JSON.stringify([
      area.id,
      area.name,
      renaming === area.id,
      recovery.writable,
      area.maps.map(m => [m.state, m.problem]),
    ]);
    const old = [...rows.children].find(
      row => (row as HTMLElement).dataset.signature === signature,
    ) as HTMLElement | undefined;
    const row = old ?? buildRow(area);
    row.dataset.signature = signature;
    const progress = row.querySelector('.saved-area-progress');
    if (progress) progress.textContent = areaProgress(area);
    const bar = row.querySelector('progress');
    if (bar) {
      bar.max = areaTotal(area, 'tiles');
      bar.value = areaTotal(area, 'done');
    }
    return row;
  });
  if (wanted.length !== rows.children.length || wanted.some((row, i) => rows.children[i] !== row))
    rows.replaceChildren(...wanted);
  setText('saved-areas-empty', downloads.problem || WORDS.none);
  element('saved-areas-empty').hidden = downloads.areas.length > 0;
}

function showArea(area: SavedArea) {
  list().close();
  setView('map');
  preview = area;
  map.fitArea(area.bounds);
  render();
}
async function removeArea(area: SavedArea) {
  await confirmSheet({
    title: `Delete ${area.name}?`,
    body: "Its map won't be there without internet. You can download it again.",
    confirm: 'Delete',
    danger: true,
    run: () => downloads.remove(area),
  });
  renderList();
}

export function initOffline(fieldMap: FieldMap, closePopover: () => void) {
  map = fieldMap;
  leavePopover = closePopover;
  void downloads.load();
  // Downloads the last visit left unfinished carry on, once this tab may save.
  const carryOn = setInterval(() => {
    if (!recovery.writable) return;
    clearInterval(carryOn);
    void downloads.load().then(() => downloads.run());
  }, 500);

  const choice = (label: string) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = label;
    return button;
  };
  element('download-kinds').replaceChildren(
    ...KINDS.map(kind => {
      const button = choice(SOURCES[kind].label);
      button.dataset.kind = kind;
      button.addEventListener('click', () => {
        choseKinds = true;
        note = '';
        kinds = KINDS.filter(row => (row === kind) !== kinds.includes(row));
        replan();
      });
      return button;
    }),
  );
  element('download-detail').replaceChildren(
    ...DETAILS.map(row => {
      const button = choice(row.label);
      button.dataset.detail = row.id;
      button.setAttribute('role', 'radio');
      button.addEventListener('click', () => {
        choseDetail = true;
        detail = row.id;
        replan();
      });
      return button;
    }),
  );
  text('download-about', WORDS.about);
  element('map-download').addEventListener('click', openPanel);
  element('map-saved-areas').addEventListener('click', () => void openList());
  element('download-close').addEventListener('click', closePanel);
  element('download-start').addEventListener('click', () => void startDownload());
  element('saved-areas-close').addEventListener('click', () => list().close());
  element('offline-status-close').addEventListener('click', () => {
    endPreview();
    render();
  });
  map.map.on('moveend resize', replan);
  // A tile that fails is only a sign. The check says whether the internet is really gone.
  map.onTile = loaded => (loaded ? internet || probe() : internet && probe());
  addEventListener('offline', () => {
    internet = false;
    render();
  });
  addEventListener('online', probe);
  const checking = setInterval(() => {
    if (!internet && currentView() === 'map') probe();
  }, PROBE_MS);
  onLocalAppStop(() => {
    clearInterval(checking);
    clearInterval(carryOn);
    void downloads.stop();
  });
}
