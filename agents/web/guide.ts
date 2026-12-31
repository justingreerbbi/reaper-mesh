// Where the walkthrough has got to in this browser. Kept apart from its screens so that other parts of
// the portal can step aside for it.
import { recovery } from './app-state.ts';
import { openGuide, readGuide, type GuideState } from './getting-started.ts';
import { WIPE_SIGNAL } from './local-data.ts';
import { readDevices } from './remembered-devices.ts';

export const GUIDE_KEY = 'reaper-mesh.getting-started.v1';

let state: GuideState = { stage: 'skipped' };
/** The welcome is on screen. Only ever true in the visit that first offered it. */
let welcome = false;

function saved(): GuideState | undefined {
  const raw = localStorage.getItem(GUIDE_KEY);
  if (raw === null) return undefined;
  try {
    return readGuide(JSON.parse(raw));
  } catch {
    return { stage: 'skipped' };
  }
}
const keep = (next: GuideState) => localStorage.setItem(GUIDE_KEY, JSON.stringify(next));

export const guide = () => state;
export const guideWelcomes = () => welcome;

export function loadGuide() {
  try {
    // Another tab has the app open, or this browser can't save, or is still being erased.
    if (!recovery.writable || localStorage.getItem(WIPE_SIGNAL)) return;
    ({ state, welcome } = openGuide(saved(), readDevices(localStorage).length > 0, keep));
  } catch {
    // Storage is blocked, so nothing could be remembered. Stays skipped.
  }
}
export function setGuide(next: GuideState) {
  state = next;
  welcome = false;
  try {
    keep(next);
  } catch {
    // Applies for this visit. What was saved before already stops the welcome from returning.
  }
}
export const guideRuns = () => state.stage === 'active';
/** Whether the walkthrough is running and hasn't reached private messages, its last step. */
export const guideBeforePrivate = () => guideRuns() && !state.hello;
