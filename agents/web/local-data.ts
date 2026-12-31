import { OFFLINE_DATABASE } from './offline-store.ts';

export const WIPE_SIGNAL = 'reaper-mesh.wipe.v1';
export const RECOVERY_LOCK = 'reaper-mesh-usb-recovery-v1';
/** Left in some browsers by a feature that was removed (D65). Nothing reads or writes it now. */
const RETIRED_DATABASE = 'reaper-mesh-signals';
function deleteDatabase(name: string) {
  return new Promise<void>((resolve, reject) => {
    const request = indexedDB.deleteDatabase(name);
    request.onsuccess = () => resolve();
    request.onerror = () => reject(request.error);
    request.onblocked = () => resolve(); // Finishes once other tabs close their connections.
  });
}
/** Deletes the saved maps and the retired database, so a wipe leaves nothing behind. */
export async function deleteAppDatabases() {
  await deleteDatabase(OFFLINE_DATABASE);
  await deleteDatabase(RETIRED_DATABASE);
}
/**
 * Erases this browser's Reaper Mesh data, for a wipe just asked for and for one that a closed page
 * or a crash cut short. The marker goes last, so stopping anywhere leaves the wipe to be finished on
 * the next load. Fails, leaving the marker, while another tab still holds the data.
 */
export async function eraseLocalData(options: {
  local: LocalStore;
  session: LocalStore;
  locks?: Pick<LockManager, 'request'>;
  deleteDatabase: () => Promise<void>;
  timeoutMs?: number;
}) {
  const { local, session, locks, deleteDatabase, timeoutMs = 5000 } = options;
  const erase = async () => {
    clearLocalAppData(session);
    clearLocalAppData(local, true);
    await deleteDatabase();
    local.removeItem(WIPE_SIGNAL);
  };
  // Without Web Locks, BrowserRecovery never admits any writer.
  if (!locks) return erase();
  await locks.request(
    RECOVERY_LOCK,
    { mode: 'exclusive', signal: AbortSignal.timeout(timeoutMs) },
    erase,
  );
}
type LocalStore = Pick<Storage, 'length' | 'key' | 'removeItem'>;
/** Clear only Reaper Mesh data, retaining other applications on the same origin. */
export function clearLocalAppData(store: LocalStore, keepSignal = false): void {
  const keys: string[] = [];
  for (let index = 0; index < store.length; index++) {
    const key = store.key(index);
    if (key?.startsWith('reaper-mesh.') && (!keepSignal || key !== WIPE_SIGNAL)) keys.push(key);
  }
  for (const key of keys) store.removeItem(key);
  for (let index = 0; index < store.length; index++) {
    const key = store.key(index);
    if (key?.startsWith('reaper-mesh.') && (!keepSignal || key !== WIPE_SIGNAL))
      throw new Error('Some local data could not be removed.');
  }
}
