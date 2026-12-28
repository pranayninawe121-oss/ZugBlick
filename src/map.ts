import { Map as MapLibre, setWorkerCount, setWorkerUrl, type ExpressionSpecification, type GeoJSONSource, type StyleSpecification } from 'maplibre-gl';
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url';
import type { Feature, FeatureCollection } from 'geojson';
import { bodyOf, positionOf, stationName, statusOf, type LngLat, type Place, type Train } from './model.ts';
import { type Sight } from './extras.ts';
import outline from './germany.json';

// Without this the bundled site has no worker file, and the map stays blank.
setWorkerUrl(workerUrl);
setWorkerCount(2);

export type Theme = 'light' | 'dark';
export const MAPS = ['simple', 'satellite', 'railway', 'terrain', 'streets'] as const;
export type MapKind = (typeof MAPS)[number];

/** Photos need light labels, the street map dark ones, whatever the rest of the app is doing. */
const toneOf = (theme: Theme, kind: MapKind): Theme => (kind === 'satellite' ? 'dark' : kind === 'streets' ? 'light' : theme);

const ext = (href: string, text: string) => `<a href="${href}" target="_blank" rel="noopener">${text}</a>`;
type Sources = StyleSpecification['sources'];
/** Extra layers over the base map. All three are free for non-commercial sites that show these credits. */
const EXTRA: Record<'satellite' | 'railway' | 'terrain', Sources[string]> = {
  satellite: {
    type: 'raster', tileSize: 256, maxzoom: 14,
    tiles: ['https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless-2024_3857/default/g/{z}/{y}/{x}.jpg'],
    attribution: `${ext('https://s2maps.eu', 'Sentinel-2 cloudless - https://s2maps.eu')} by ${ext('https://eox.at', 'EOX IT Services GmbH')} (Contains modified Copernicus Sentinel data 2024)`,
  },
  railway: {
    type: 'raster', tileSize: 256, minzoom: 2, maxzoom: 19,
    tiles: ['https://tiles.openrailwaymap.org/standard/{z}/{x}/{y}.png'],
    attribution: `Data ${ext('https://www.openstreetmap.org/copyright', '© OpenStreetMap contributors')}, Style: ${ext('https://creativecommons.org/licenses/by-sa/2.0/', 'CC-BY-SA 2.0')} ${ext('https://www.openrailwaymap.org/', 'OpenRailwayMap')}`,
  },
  terrain: {
    type: 'raster-dem', tileSize: 512, maxzoom: 12, encoding: 'terrarium',
    tiles: ['https://tiles.mapterhorn.com/{z}/{x}/{y}.webp'],
    attribution: ext('https://mapterhorn.com/attribution', '© Mapterhorn'),
  },
};

// Paper-pale by day, a night journey after dark. Only the trains and the picked route carry colour.
const COLORS = {
  light: { ontime: '#0b8a60', late: '#e88a00', verylate: '#d01f45', unknown: '#7d8698', edge: '#ffffff', text: '#10141f', route: '#2536c8', pick: '#2536c8', rail: '#a9b1c2', land: '#f3f4f7', water: '#d2dae8', green: '#e8ecee', soft: '#dfe3ea' },
  dark: { ontime: '#4fcf9b', late: '#ffab3d', verylate: '#ff6a7e', unknown: '#8792a8', edge: '#0b0f19', text: '#f1f3f8', route: '#ffdf94', pick: '#ffdf94', rail: '#46526d', land: '#192031', water: '#0b0f19', green: '#1c2536', soft: '#26304a' },
};

const empty: FeatureCollection = { type: 'FeatureCollection', features: [] };

/** Haze at the horizon, seen when riding along. */
const skyOf = (theme: Theme): NonNullable<StyleSpecification['sky']> => ({
  'sky-color': theme === 'dark' ? '#070a12' : '#b4c4e0',
  'horizon-color': theme === 'dark' ? '#2c3857' : '#ffffff',
  'fog-color': COLORS[theme].land,
  'sky-horizon-blend': 0.7,
  'horizon-fog-blend': 0.6,
  'fog-ground-blend': 0.7,
});

/** Plain outline, used when the background map cannot load, so trains still show. */
function fallbackStyle(theme: Theme): StyleSpecification {
  const c = COLORS[theme];
  return {
    version: 8,
    sources: {
      land: {
        type: 'geojson',
        data: {
          type: 'Feature',
          properties: {},
          geometry: { type: 'MultiPolygon', coordinates: (outline as LngLat[][]).map((ring) => [ring]) },
        },
      },
    },
    sky: skyOf(theme),
    layers: [
      { id: 'bg', type: 'background', paint: { 'background-color': c.water } },
      { id: 'land', type: 'fill', source: 'land', paint: { 'fill-color': c.land } },
      { id: 'edge', type: 'line', source: 'land', paint: { 'line-color': c.rail } },
    ],
  };
}

/** Turns the general street map into a railway map: roads step back, tracks come forward. */
function restyle(style: StyleSpecification, theme: Theme): StyleSpecification {
  const c = COLORS[theme];
  const layers: StyleSpecification['layers'] = [];
  let tiles = '';
  for (const layer of style.layers) {
    if (layer.type === 'raster' || /^railway/.test(layer.id)) continue;
    const kind = 'source-layer' in layer ? layer['source-layer'] : '';
    if ('source' in layer && kind) tiles = layer.source as string;
    if (layer.type === 'background') layer.paint = { 'background-color': c.land };
    else if (layer.type === 'fill') {
      const color = kind === 'water' ? c.water : kind === 'building' || kind === 'landuse' || kind === 'aeroway' || kind === 'transportation' ? c.soft : c.green;
      layer.paint = { 'fill-color': color };
    } else if (layer.type === 'line') {
      layer.paint = { ...layer.paint, 'line-color': kind === 'waterway' ? c.water : kind === 'boundary' ? c.rail : c.soft };
      if (kind === 'transportation') layer.minzoom = Math.max(layer.minzoom ?? 0, 10);
    } else if (layer.type === 'symbol') {
      if (kind === 'transportation_name') layer.minzoom = Math.max(layer.minzoom ?? 0, 14);
      layer.paint = { ...layer.paint, 'text-color': c.text, 'text-halo-color': c.land, 'text-halo-width': 1.4 };
      // The default labels are English. Use the names people see at German stations.
      if (kind === 'place' && layer.layout) layer.layout['text-field'] = ['coalesce', ['get', 'name:de'], ['get', 'name']];
    }
    if (layer.maxzoom !== undefined && layer.maxzoom <= (layer.minzoom ?? 0)) continue;
    layers.push(layer);
  }
  if (tiles) {
    const labels = layers.findIndex((l) => l.type === 'symbol');
    layers.splice(labels < 0 ? layers.length : labels, 0, {
      id: 'tracks',
      type: 'line',
      source: tiles,
      'source-layer': 'transportation',
      minzoom: 8,
      filter: ['==', ['get', 'class'], 'rail'],
      paint: { 'line-color': c.rail, 'line-width': ['interpolate', ['linear'], ['zoom'], 8, 0.8, 12, 1.6, 16, 3] },
    });
  }
  if (tiles)
    layers.push({
      id: 'towers',
      type: 'fill-extrusion',
      source: tiles,
      'source-layer': 'building',
      minzoom: 13.5,
      paint: {
        'fill-extrusion-color': c.soft,
        'fill-extrusion-height': ['coalesce', ['get', 'render_height'], 6],
        'fill-extrusion-base': ['coalesce', ['get', 'render_min_height'], 0],
        'fill-extrusion-opacity': 0.8,
      },
    });
  return { ...style, layers, sky: skyOf(theme) };
}

/** Adds photos, railway lines or hills to the base map, under its labels. */
function dress(style: StyleSpecification, kind: MapKind, theme: Theme): StyleSpecification {
  if (kind === 'simple' || kind === 'streets') return style;
  const layers = [...style.layers];
  const insert = (index: number, layer: StyleSpecification['layers'][number]) => layers.splice(index < 0 ? layers.length : index, 0, layer);
  if (kind === 'satellite') {
    // Keep only what the photo cannot show: names, borders and the tracks.
    const kept = layers.filter((l) => l.type === 'background' || l.type === 'symbol' || l.id === 'tracks' || l.id === 'edge' || /^boundary/.test(l.id));
    layers.splice(0, layers.length, ...kept.map((l) => (l.id === 'tracks' ? { ...l, paint: { ...l.paint, 'line-color': '#ffffff', 'line-opacity': 0.75 } } as typeof l : l)));
    insert(1, { id: 'photo', type: 'raster', source: 'extra' });
  } else if (kind === 'railway') {
    const plain = layers.findIndex((l) => l.id === 'tracks');
    if (plain >= 0) layers.splice(plain, 1);
    insert(layers.findIndex((l) => l.type === 'symbol'), { id: 'lines', type: 'raster', source: 'extra' });
  } else {
    insert(layers.findIndex((l) => l.type === 'line'), {
      id: 'hills', type: 'hillshade', source: 'extra',
      paint: theme === 'dark'
        ? { 'hillshade-shadow-color': '#03060d', 'hillshade-highlight-color': '#4a5a80', 'hillshade-accent-color': '#0b0f19', 'hillshade-exaggeration': 0.7 }
        : { 'hillshade-shadow-color': '#4d5a75', 'hillshade-highlight-color': '#ffffff', 'hillshade-accent-color': '#8d9ab3', 'hillshade-exaggeration': 0.55 },
    });
  }
  return { ...style, sources: { ...style.sources, extra: EXTRA[kind] }, layers };
}

async function loadStyle(theme: Theme, kind: MapKind): Promise<StyleSpecification> {
  return dress(await loadBase(theme, kind), kind, theme);
}

/** The full street map keeps its own colours. It only needs German names. */
function streets(style: StyleSpecification): StyleSpecification {
  for (const layer of style.layers)
    if (layer.type === 'symbol' && layer['source-layer'] === 'place' && layer.layout) layer.layout['text-field'] = ['coalesce', ['get', 'name:de'], ['get', 'name']];
  return { ...style, sky: skyOf('light') };
}

async function loadBase(theme: Theme, kind: MapKind): Promise<StyleSpecification> {
  try {
    const name = kind === 'streets' ? 'liberty' : theme === 'dark' ? 'dark' : 'positron';
    const response = await fetch(`https://tiles.openfreemap.org/styles/${name}`, {
      signal: AbortSignal.timeout(8000),
    });
    if (!response.ok) throw new Error(String(response.status));
    const style = (await response.json()) as StyleSpecification;
    return kind === 'streets' ? streets(style) : restyle(style, theme);
  } catch {
    return fallbackStyle(theme);
  }
}

/** The front of a train, seen from above. */
function nose(fill: string, edge: string, glass: string): ImageData {
  const size = 48;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const c = canvas.getContext('2d')!;
  const shape = () => {
    c.beginPath();
    c.moveTo(14, 34);
    c.bezierCurveTo(14, 20, 18, 8, 24, 5);
    c.bezierCurveTo(30, 8, 34, 20, 34, 34);
    c.closePath();
  };
  shape();
  c.lineJoin = 'round';
  c.lineWidth = 6;
  c.strokeStyle = edge;
  c.stroke();
  c.fillStyle = fill;
  c.fill();
  c.beginPath();
  c.ellipse(24, 19, 4.5, 5, 0, 0, Math.PI * 2);
  c.fillStyle = glass;
  c.fill();
  return c.getImageData(0, 0, size, size);
}

/** Drawn length in pixels at a zoom, and real length in km, whichever is longer on screen. */
const PIXELS = { long: 1, regional: 0.75, suburban: 0.6 };
const REAL = { long: 0.35, regional: 0.15, suburban: 0.12 };
function trainLength(kind: Train['kind'], zoom: number): number {
  const px = Math.min(44, 15 + Math.max(0, zoom - 5) * 5) * PIXELS[kind];
  const kmPerPixel = (78.27 * Math.cos((51 * Math.PI) / 180)) / 2 ** zoom;
  return Math.max(px * kmPerPixel, REAL[kind]);
}

export class TrainMap {
  readonly gl: MapLibre;
  private theme: Theme;
  private ready = false;
  private turn = 0;
  private route: LngLat[] = [];
  private stops: Place[] = [];
  private me: LngLat | null = null;

  static async create(theme: Theme, kind: MapKind, view: { center: LngLat; zoom: number }): Promise<TrainMap> {
    const tone = toneOf(theme, kind);
    return new TrainMap(tone, await loadStyle(tone, kind), view);
  }

  private constructor(theme: Theme, style: StyleSpecification, view: { center: LngLat; zoom: number }) {
    this.theme = theme;
    this.gl = new MapLibre({
      container: 'map',
      style,
      ...view,
      minZoom: 4,
      maxZoom: 17,
      maxPitch: 70,
      dragRotate: false,
      pitchWithRotate: false,
      attributionControl: {
        compact: false,
        customAttribution:
          'Trains: <a href="https://transitous.org/sources/" target="_blank" rel="noopener">Transitous</a>',
      },
    });
    this.gl.touchZoomRotate.disableRotation();
    this.gl.on('style.load', () => this.addLayers());
  }

  /** Changes the background. A slow answer to an earlier choice never replaces a later one. */
  async setLook(theme: Theme, kind: MapKind) {
    const turn = ++this.turn;
    const tone = toneOf(theme, kind);
    const style = await loadStyle(tone, kind);
    if (turn !== this.turn) return;
    this.theme = tone;
    this.ready = false;
    this.gl.setStyle(style, { diff: false });
  }

  private addLayers() {
    const gl = this.gl;
    const c = COLORS[this.theme];
    for (const key of ['ontime', 'late', 'verylate', 'unknown'] as const)
      if (!gl.hasImage(key)) gl.addImage(key, nose(c[key], c.edge, c.edge), { pixelRatio: 2 });
    for (const id of ['route', 'stops', 'stations', 'bodies', 'trains', 'picked', 'ghost', 'me']) gl.addSource(id, { type: 'geojson', data: empty });

    gl.addLayer({ id: 'route', type: 'line', source: 'route', layout: { 'line-join': 'round', 'line-cap': 'round' }, paint: { 'line-color': c.route, 'line-width': 4, 'line-opacity': 0.75 } });
    gl.addLayer({ id: 'stations', type: 'circle', source: 'stations', minzoom: 7, paint: { 'circle-radius': 4, 'circle-color': c.edge, 'circle-stroke-color': c.text, 'circle-stroke-width': 1.5 } });
    gl.addLayer({ id: 'stops', type: 'circle', source: 'stops', paint: { 'circle-radius': 5, 'circle-color': c.edge, 'circle-stroke-color': c.route, 'circle-stroke-width': 3 } });
    gl.addLayer({ id: 'picked', type: 'circle', source: 'picked', paint: { 'circle-radius': 11, 'circle-color': c.pick, 'circle-stroke-color': c.text, 'circle-stroke-width': 2 } });
    const thick = (z5: number, z10: number, z15: number): ExpressionSpecification => ['interpolate', ['linear'], ['zoom'], 5, z5, 10, z10, 15, z15];
    gl.addLayer({
      id: 'glow',
      type: 'line',
      source: 'bodies',
      filter: ['==', ['get', 'picked'], true],
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: { 'line-color': c.pick, 'line-width': thick(15, 20, 26) },
    });
    gl.addLayer({
      id: 'case',
      type: 'line',
      source: 'bodies',
      layout: { 'line-cap': 'round', 'line-join': 'round', 'line-sort-key': ['get', 'delay'] },
      paint: { 'line-color': c.edge, 'line-width': thick(6.5, 9.5, 13) },
    });
    gl.addLayer({
      id: 'bodies',
      type: 'line',
      source: 'bodies',
      layout: { 'line-join': 'round', 'line-sort-key': ['get', 'delay'] },
      // The gaps are the joins between carriages.
      paint: {
        'line-color': ['match', ['get', 'status'], 'ontime', c.ontime, 'late', c.late, 'verylate', c.verylate, c.unknown],
        'line-width': thick(4, 6.5, 9),
        'line-dasharray': [1.7, 0.25],
      },
    });
    gl.addLayer({
      id: 'trains',
      type: 'symbol',
      source: 'trains',
      layout: {
        'icon-image': ['get', 'status'],
        'icon-rotate': ['get', 'bearing'],
        'icon-rotation-alignment': 'map',
        'icon-pitch-alignment': 'map',
        'icon-allow-overlap': true,
        'icon-ignore-placement': true,
        'icon-size': thick(0.46, 0.7, 0.95),
        // Late trains draw on top.
        'symbol-sort-key': ['get', 'delay'],
      },
    });
    gl.addLayer({
      id: 'labels',
      type: 'symbol',
      source: 'trains',
      minzoom: 6.5,
      layout: { 'text-field': ['get', 'name'], 'text-font': ['Noto Sans Regular'], 'text-size': 12, 'text-offset': [0, 1.5], 'text-anchor': 'top', 'text-optional': true, 'symbol-sort-key': ['-', 0, ['get', 'delay']] },
      paint: { 'text-color': c.text, 'text-halo-color': c.edge, 'text-halo-width': 1.6 },
    });
    gl.addLayer({ id: 'ghost', type: 'circle', source: 'ghost', paint: { 'circle-radius': 9, 'circle-color': c.pick, 'circle-stroke-color': c.text, 'circle-stroke-width': 3 } });
    gl.addLayer({ id: 'me', type: 'circle', source: 'me', paint: { 'circle-radius': 7, 'circle-color': c.text, 'circle-stroke-color': c.edge, 'circle-stroke-width': 3 } });
    this.ready = true;
    this.setRoute(this.route, this.stops);
    this.setMe(this.me);
  }

  private set(id: string, data: FeatureCollection) {
    if (this.ready) (this.gl.getSource(id) as GeoJSONSource | undefined)?.setData(data);
  }

  setRoute(path: LngLat[], stops: Place[]) {
    this.route = path;
    this.stops = stops;
    this.set('route', path.length > 1 ? { type: 'FeatureCollection', features: [{ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: path } }] } : empty);
    this.set('stops', points(stops));
  }

  setStations(places: Place[]) {
    this.set('stations', points(places));
  }

  /** `alone` marks a train the map has not loaded, so it has no body to draw. */
  drawTrains(trains: Train[], now: number, pickedId: string | null, alone: LngLat | null) {
    const zoom = this.gl.getZoom();
    const bodies: Feature[] = [];
    const heads: Feature[] = [];
    for (const t of trains) {
      const line = bodyOf(t, now, trainLength(t.kind, zoom));
      const head = line[line.length - 1];
      const properties = { id: t.id, name: t.name, status: statusOf(t.delay), bearing: positionOf(t, now).bearing, delay: t.delay ?? -100, picked: t.id === pickedId };
      bodies.push({ type: 'Feature', properties, geometry: { type: 'LineString', coordinates: line } });
      heads.push({ type: 'Feature', properties, geometry: { type: 'Point', coordinates: head } });
    }
    this.set('bodies', { type: 'FeatureCollection', features: bodies });
    this.set('trains', { type: 'FeatureCollection', features: heads });
    this.set('picked', alone ? { type: 'FeatureCollection', features: [{ type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: alone } }] } : empty);
  }

  /** Where the selected train will be at the time chosen on the slider. */
  setGhost(at: LngLat | null) {
    this.set('ghost', at ? { type: 'FeatureCollection', features: [{ type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: at } }] } : empty);
  }

  setMe(at: LngLat | null) {
    this.me = at;
    this.set('me', at ? { type: 'FeatureCollection', features: [{ type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: at } }] } : empty);
  }

  /** Towns and named water in the map tiles already loaded, for the view from the window. */
  sights(): Sight[] {
    const tiles = Object.entries(this.gl.getStyle()?.sources ?? {}).find(([, s]) => s.type === 'vector')?.[0];
    if (!tiles) return [];
    const read = (layer: string, kind: Sight['kind'], keep: (p: Record<string, unknown>) => boolean) =>
      this.gl.querySourceFeatures(tiles, { sourceLayer: layer }).filter((f) => f.properties.name && keep(f.properties)).flatMap((f) => {
        const g = f.geometry;
        const name = String(f.properties['name:de'] ?? f.properties.name);
        const spots = g.type === 'Point' ? [g.coordinates] : g.type === 'LineString' ? g.coordinates : g.type === 'MultiLineString' ? g.coordinates.flat() : [];
        return spots.map((at) => ({ name, kind, at: at as LngLat }));
      });
    return [
      ...read('place', 'town', (p) => /^(city|town|village|suburb)$/.test(String(p.class))),
      ...read('waterway', 'water', (p) => /^(river|canal)$/.test(String(p.class))),
      ...read('water_name', 'water', () => true),
    ];
  }

  /** Nearest train or station under a finger-sized area. */
  hit(point: { x: number; y: number }): { train?: string; station?: { id: string; name: string } } | null {
    if (!this.ready) return null;
    const r = 16;
    const found = this.gl.queryRenderedFeatures(
      [[point.x - r, point.y - r], [point.x + r, point.y + r]],
      { layers: ['trains', 'stops', 'stations'] },
    );
    const away = (f: (typeof found)[number]) => {
      const p = this.gl.project((f.geometry as GeoJSON.Point).coordinates as LngLat);
      return Math.hypot(p.x - point.x, p.y - point.y);
    };
    const nearest = (layers: string[]) =>
      found.filter((f) => layers.includes(f.layer.id)).sort((a, b) => away(a) - away(b))[0];
    const train = nearest(['trains']);
    const stop = nearest(['stops', 'stations']);
    if (train && (!stop || away(train) <= away(stop) + 6)) return { train: train.properties.id };
    return stop ? { station: { id: stop.properties.id, name: stop.properties.name } } : null;
  }
}

const points = (places: Place[]): FeatureCollection => ({
  type: 'FeatureCollection',
  features: places
    .filter((p) => p.stopId)
    .map((p) => ({
      type: 'Feature',
      properties: { id: p.stopId, name: stationName(p.name) },
      geometry: { type: 'Point', coordinates: [p.lon, p.lat] },
    })),
});
