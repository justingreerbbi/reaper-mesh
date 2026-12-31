// Saved map areas and their tiles, in this browser's IndexedDB.
import { type Bounds, type MapState, type SavedMap, type Tile } from './offline-maps.ts';

export const OFFLINE_DATABASE = 'reaper-mesh-maps';

export type WebMap = SavedMap & {
  tiles: number;
  bytes: number;
  /** Paused is the person's choice. Failed says why in `problem`, and can be tried again unless it's `final`. */
  state: MapState;
  problem?: string;
  /** It stopped because the connection went, so it carries on by itself when that's back. */
  lost?: boolean;
  final?: boolean;
};
export type SavedArea = {
  id: string;
  name: string;
  bounds: Bounds;
  createdAt: number;
  maps: WebMap[];
};

const asked = <T>(request: IDBRequest<T>) =>
  new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
const finished = (transaction: IDBTransaction) =>
  new Promise<void>((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onabort = transaction.onerror = () =>
      reject(transaction.error ?? new Error('The browser could not save the map.'));
  });
const tilesOfMap = (id: string) => IDBKeyRange.bound([id], [id, []]);

export class OfflineStore {
  #database: Promise<IDBDatabase> | undefined;
  #closed = false;

  #open() {
    if (this.#closed) return Promise.reject(new Error('Saved maps are closed.'));
    this.#database ??= new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open(OFFLINE_DATABASE, 1);
      request.onupgradeneeded = () => {
        request.result.createObjectStore('areas', { keyPath: 'id' });
        request.result.createObjectStore('tiles');
      };
      request.onsuccess = () => {
        // A wipe in another tab can't delete the database while this one holds it open.
        request.result.onversionchange = () => this.close();
        resolve(request.result);
      };
      request.onerror = () => reject(request.error);
    });
    return this.#database;
  }
  close() {
    this.#closed = true;
    void this.#database?.then(database => database.close()).catch(() => {});
  }

  async areas(): Promise<SavedArea[]> {
    const database = await this.#open();
    const rows = await asked<SavedArea[]>(
      database.transaction('areas').objectStore('areas').getAll(),
    );
    return rows.sort((a, b) => b.createdAt - a.createdAt);
  }
  async putArea(area: SavedArea) {
    const transaction = (await this.#open()).transaction('areas', 'readwrite');
    transaction.objectStore('areas').put(area);
    await finished(transaction);
  }
  async deleteArea(area: SavedArea) {
    const transaction = (await this.#open()).transaction(['areas', 'tiles'], 'readwrite');
    transaction.objectStore('areas').delete(area.id);
    for (const map of area.maps) transaction.objectStore('tiles').delete(tilesOfMap(map.id));
    await finished(transaction);
  }

  /** The tile and the count it brings its map to are saved together, so neither can be ahead. */
  async putTile(area: SavedArea, map: WebMap, tile: Tile, data: ArrayBuffer) {
    const transaction = (await this.#open()).transaction(['areas', 'tiles'], 'readwrite');
    transaction.objectStore('tiles').put(data, [map.id, ...tile]);
    map.done++;
    map.bytes += data.byteLength;
    transaction.objectStore('areas').put(area);
    try {
      await finished(transaction);
    } catch (error) {
      map.done--;
      map.bytes -= data.byteLength;
      throw error;
    }
  }
  /** Undefined when it isn't saved. Empty when the map has nothing there. */
  async tile(map: string, tile: Tile): Promise<ArrayBuffer | undefined> {
    const database = await this.#open();
    return asked(
      database
        .transaction('tiles')
        .objectStore('tiles')
        .get([map, ...tile]),
    );
  }
  /** The tiles a stopped download already has, as `z/x/y`. */
  async saved(map: string): Promise<Set<string>> {
    const database = await this.#open();
    const keys = await asked(
      database.transaction('tiles').objectStore('tiles').getAllKeys(tilesOfMap(map)),
    );
    return new Set(keys.map(key => (key as IDBValidKey[]).slice(1).join('/')));
  }
}
