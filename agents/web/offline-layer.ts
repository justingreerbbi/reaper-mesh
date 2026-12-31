// Draws saved maps on the Leaflet map from this browser's storage. Nothing here uses the network.
import L from 'leaflet';
import { SOURCES, type Tile } from './offline-maps.ts';
import type { OfflineStore, WebMap } from './offline-store.ts';

const SavedPictures = L.GridLayer.extend({
  createTile(this: L.GridLayer & { read: Read }, at: L.Coords, done: L.DoneCallback) {
    const image = document.createElement('img');
    image.alt = '';
    const size = this.getTileSize();
    image.width = size.x;
    image.height = size.y;
    void this.read([at.z, at.x, at.y])
      .then(data => {
        if (!data?.byteLength) return done(undefined, image);
        const url = URL.createObjectURL(new Blob([data]));
        image.onload = image.onerror = () => {
          URL.revokeObjectURL(url);
          done(undefined, image);
        };
        image.src = url;
      })
      .catch(error => done(error, image));
    return image;
  },
}) as unknown as new (options: L.GridLayerOptions) => L.GridLayer & { read: Read };
type Read = (tile: Tile) => Promise<ArrayBuffer | undefined>;

const boundsOf = ({ bounds: [west, south, east, north] }: WebMap) =>
  // Leaflet's limits can't cross the 180th meridian, and without them it only looks for more tiles.
  west <= east ? L.latLngBounds([south, west], [north, east]) : undefined;

export function drawSaved(
  group: L.LayerGroup,
  store: OfflineStore,
  maps: readonly WebMap[],
  light: boolean,
  imperial: boolean,
) {
  const streets = maps.filter(map => map.kind === 'streets');
  for (const map of maps) {
    if (map.kind === 'streets') continue;
    const layer = new SavedPictures({
      bounds: boundsOf(map),
      maxNativeZoom: map.maxZoom,
      maxZoom: 22,
      attribution: SOURCES[map.kind].credit,
    });
    layer.read = tile => store.tile(map.id, tile);
    layer.addTo(group);
  }
  if (!streets.length) return;
  // The street map needs a much larger library, loaded the first time one is shown.
  void import('./offline-streets.ts')
    .then(({ streetsLayer }) => {
      if ((group as L.LayerGroup & { _map?: L.Map })._map)
        streetsLayer(store, streets, light, imperial).addTo(group);
    })
    .catch(() => {
      const status = document.getElementById('offline-status-text');
      if (status) status.textContent = 'The saved Streets map could not be drawn. Reload the page.';
    });
}
