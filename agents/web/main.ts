// Web agent entry point: wires the UI modules together and runs the render loop.
import 'leaflet/dist/leaflet.css';
import './style.css';
import { WIPE_SIGNAL } from './local-data.ts';
import {
  applyTheme,
  current,
  encryption,
  models,
  privateVault,
  recovery,
  render,
  setError,
  setRenderer,
} from './app-state.ts';
import {
  initAccess,
  isAppStopped,
  onLocalAppStop,
  renderAccess,
  renderPinSettings,
  resumeWipe,
} from './access-ui.ts';
import {
  initMessages,
  openConversation,
  renderInbox,
  renderMessages,
  returnToConversation,
} from './messages-ui.ts';
import { initChannels, openChannel, openChannelId, renderChannels } from './channels-ui.ts';
import { initPrivate, renderPrivate, tickPrivate } from './private-ui.ts';
import { initLocation, renderLocation, tickLocation } from './location-ui.ts';
import { tickReactions } from './reaction-share.ts';
import { initReset, renderReset } from './reset-ui.ts';
import { initUpdate, renderUpdate } from './update-ui.ts';
import { initNetwork, renderNetwork } from './network-ui.ts';
import { initSettings, renderBluetooth, renderGeneral, settleLateSave } from './settings-ui.ts';
import { settleCommands } from './config-save.ts';
import { followsBrowser, openPrecision } from './position-feed.ts';
import { fieldMap, initMap, mapWorkspace, renderMap } from './map-ui.ts';
import {
  connectOnLoad,
  initConnection,
  isBrowsing,
  renderConnection,
  resumeBrowsing,
} from './connection-ui.ts';
import { initRepeater, renderRepeater, tickRepeater } from './repeater-ui.ts';
import { initTestOnce, tickTestOnce } from './test-once-ui.ts';
import { initFieldTest, renderFieldTest, tickFieldTest } from './field-test-ui.ts';
import { initGuide, renderGuide } from './getting-started-ui.ts';
import { initNodes, renderNodes } from './nodes-ui.ts';
import { initDevice, renderDevice } from './device-ui.ts';
import { currentPage, currentView, initNavigation, openPage, setView } from './nav.ts';
import { PlaceKeeper } from './place.ts';
import { hydrateIcons, syncSegmented } from './ui.ts';
import { keepAppOffline } from './offline-app.ts';

keepAppOffline();
applyTheme();
hydrateIcons();
setRenderer(renderApp);
initNavigation();
initAccess();
initMessages();
initChannels();
initPrivate();
initLocation();
initNetwork();
initReset();
initUpdate();
initSettings();
initMap();
initConnection();
initNodes();
initDevice();
initFieldTest();
initRepeater();
initTestOnce();
initGuide();

const places = new PlaceKeeper(sessionStorage, localStorage, () => recovery.writable);
/** Nothing is saved before the last place is back, or the starting screen would replace it. */
let placed = false;
function returnToPlace() {
  const place = places.read();
  if (place) {
    if (place.page === 'channel') openChannel(place.channel!);
    else if (place.page !== 'home') openPage(place.page);
    setView(place.view);
    returnToConversation(place.conversation);
    if (place.browsing) resumeBrowsing();
  }
  placed = true;
}
function keepPlace() {
  if (!placed || isAppStopped()) return;
  places.save({
    view: currentView(),
    page: currentPage(),
    channel: openChannelId(),
    conversation: openConversation(),
    browsing: isBrowsing(),
  });
}
returnToPlace();

function renderApp() {
  if (isAppStopped()) return;
  keepPlace();
  const model = current();
  // Following this browser is kept here for each board, and the draft shows it as a position choice.
  model.followsBrowser = followsBrowser(localStorage, model.adapter.connection.device);
  model.positionPrecision = openPrecision(
    localStorage,
    model.adapter.connection.device,
    model.adapter.connection.sync.config?.position,
  );
  model.refresh();
  const { connection, active, cleanupError } = model.adapter;
  tickFieldTest();
  tickRepeater();
  tickTestOnce();
  if (renderAccess(active)) {
    mapWorkspace.update();
    return;
  }
  const ready = connection.sync.state === 'ready';
  renderConnection(model, active, cleanupError);
  renderPinSettings();
  renderGeneral();
  renderBluetooth();
  renderNetwork();
  renderReset();
  renderUpdate();
  tickPrivate();
  tickLocation();
  tickReactions();
  renderMessages();
  renderPrivate();
  renderLocation();
  renderInbox();
  renderNodes();
  renderChannels();
  renderDevice();
  renderRepeater();
  mapWorkspace.update();
  renderMap();
  renderFieldTest();
  renderGuide();
  syncSegmented();
  settleCommands(model, ready, setError, settleLateSave);
}

const timer = setInterval(render, 100);
// A hidden tab's timers run about once a minute, so a message that arrives there is handled at once.
let newest: unknown;
function renderArrivals() {
  if (document.visibilityState !== 'hidden') return;
  const last = current().adapter.connection.inbox.history.at(-1);
  if (last === newest) return;
  newest = last;
  render();
}
models.demo.adapter.onReceive = models.usb.adapter.onReceive = renderArrivals;
onLocalAppStop(() => clearInterval(timer));
if (localStorage.getItem(WIPE_SIGNAL)) void resumeWipe();
// The browser can bring back a page it kept in memory, but its timers and locks are gone.
window.addEventListener('pageshow', event => {
  if (event.persisted) location.reload();
});
window.addEventListener('pagehide', () => {
  keepPlace();
  clearInterval(timer);
  encryption?.lock();
  privateVault.lock();
  void models.demo.adapter.disconnect();
  void models.usb.adapter.disconnect();
  recovery.release();
});
document.addEventListener('visibilitychange', render);
window.addEventListener('focus', render);
render();
fieldMap.invalidate();
void connectOnLoad().catch(() => {});
