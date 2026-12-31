// Draws saved street maps with MapLibre. Apart, so its library only loads when it's needed.
import { addProtocol, setWorkerUrl } from 'maplibre-gl';
import { maplibreGL } from '@maplibre/maplibre-gl-leaflet';
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url';
import { savedStyle, SOURCES, type Tile } from './offline-maps.ts';
import type { OfflineStore, WebMap } from './offline-store.ts';

setWorkerUrl(workerUrl);
let store: OfflineStore | undefined;
addProtocol('saved', async ({ url }) => {
  const [id, ...tile] = url.slice('saved://'.length).split('/');
  const data = await store?.tile(id, tile.map(Number) as unknown as Tile);
  // Where the map has nothing, an empty tile is drawn rather than an error.
  return { data: data ?? new ArrayBuffer(0) };
});

export function streetsLayer(
  from: OfflineStore,
  maps: readonly WebMap[],
  light: boolean,
  imperial: boolean,
) {
  store = from;
  const style = savedStyle(maps, light, {
    address: map => `saved://${map.id}/{z}/{x}/{y}`,
    imperial,
  });
  return maplibreGL({
    style: style as never,
    interactive: false,
    // Leaflet reads the credit from here and shows it with its own.
    attributionControl: { customAttribution: SOURCES.streets.credit },
  });
}
