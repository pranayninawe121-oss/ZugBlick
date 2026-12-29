import { Map as MapLibre, setWorkerCount, setWorkerUrl, type ExpressionSpecification, type GeoJSONSource, type StyleSpecification } from 'maplibre-gl';
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url';
import type { Feature, FeatureCollection } from 'geojson';
import { along, bodyOf, frontOf, positionOf, stationName, statusOf, type LngLat, type Place, type Train } from './model.ts';
import { coaches, trackHeights } from './coaches.ts';
import { SolidLayer, type SolidTrain } from './solid.ts';
import { type Sight } from './extras.ts';
import type { Rails } from './rails.ts';
import { say } from './words.ts';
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

/** What kind of train it is, in the colours people know from the platform. */
const TRAIN: Record<Train['kind'], string> = { long: '#ffffff', regional: '#d8202f', suburban: '#ffd21a' };
type Tone = 'ontime' | 'late' | 'verylate' | 'unknown';
/** The outline shows the delay. A train on time has a quiet one that sets it off from the map. */
const rimOf = (theme: Theme, kind: Train['kind'], status: Tone): string =>
  status === 'late' || status === 'verylate' ? COLORS[theme][status] : status === 'unknown' ? '#8a94a8'
  : theme === 'dark' ? COLORS.dark.edge : kind === 'regional' ? '#ffffff' : '#30384a';

// Paper-pale by day, a night journey after dark. Only the trains and the picked route carry colour.
const COLORS = {
  light: { ontime: '#0b8a60', late: '#e88a00', lateText: '#a35600', verylate: '#d01f45', unknown: '#7d8698', edge: '#ffffff', text: '#10141f', route: '#2536c8', pick: '#2536c8', rail: '#98a2b6', land: '#e6e9f0', water: '#c6d1e3', green: '#dbe2e3', soft: '#d3d8e2' },
  dark: { ontime: '#4fcf9b', late: '#ffab3d', lateText: '#ffb550', verylate: '#ff6a7e', unknown: '#8792a8', edge: '#0b0f19', text: '#f1f3f8', route: '#ffdf94', pick: '#ffdf94', rail: '#46526d', land: '#192031', water: '#0b0f19', green: '#1c2536', soft: '#26304a' },
};

const clock = new Intl.DateTimeFormat('de-DE', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Berlin' });
/** Says that a train is standing at a stop, so it does not look stuck. */
const standing = (t: Train, now: number) =>
  now < t.dep ? `\n${say('At stop until {time}', { time: clock.format(t.dep) })}` : now > t.arr ? `\n${say('At stop')}` : '';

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
      // S-Bahn lines count as light rail in many cities, such as Hamburg and Berlin.
      filter: ['any', ['==', ['get', 'class'], 'rail'], ['==', ['get', 'subclass'], 'light_rail']],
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

/** Tilt of the 3D view, and how much taller than life its hills are, so they show from far away. */
export const TILT = 58;
const RISE = 1.5;

/** Adds photos, railway lines or hills to the base map, under its labels. */
function dress(style: StyleSpecification, kind: MapKind, theme: Theme): StyleSpecification {
  if (kind === 'simple' || kind === 'streets') return style;
  const layers = [...style.layers];
  const insert = (index: number, layer: StyleSpecification['layers'][number]) => layers.splice(index < 0 ? layers.length : index, 0, layer);
  if (kind === 'satellite') {
    // Keep only what the photo cannot show: names, borders and the tracks.
    const kept = layers.filter((l) => l.type === 'background' || l.type === 'symbol' || l.id === 'tracks' || l.id === 'towers' || l.id === 'edge' || /^boundary/.test(l.id));
    layers.splice(0, layers.length, ...kept.map((l) => (l.id === 'tracks' ? { ...l, paint: { ...l.paint, 'line-color': '#ffffff', 'line-opacity': 0.75 } } as typeof l
      : l.id === 'towers' ? { ...l, paint: { ...l.paint, 'fill-extrusion-color': '#d5dae4', 'fill-extrusion-opacity': 0.65 } } as typeof l : l)));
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

/** Lightens (up) or darkens (down) a #rrggbb colour. */
function shade(hex: string, by: number): string {
  const to = by > 0 ? 255 : 0;
  const part = (at: number) => Math.round(parseInt(hex.slice(at, at + 2), 16) * (1 - Math.abs(by)) + to * Math.abs(by)).toString(16).padStart(2, '0');
  return `#${part(1)}${part(3)}${part(5)}`;
}

/** Width of the body inside a sprite, in CSS pixels. Sprites scale by the line width over this. */
const BODY = 20;
const RATIO = 4;

/**
 * The end of a train from above, drawn to meet the body line at its bottom edge.
 * Long-distance trains taper like an ICE. Local trains have a blunter front.
 */
function cab(fill: string, shell: string, front: boolean, long: boolean, rim: number): ImageData {
  const w = 34;
  const h = !front ? 13 : long ? 34 : 25;
  const canvas = document.createElement('canvas');
  canvas.width = w * RATIO;
  canvas.height = (h + 3) * RATIO;
  const c = canvas.getContext('2d')!;
  c.scale(RATIO, RATIO);
  c.translate(0, 3); // Room for a broad outline at the tip.
  const mid = w / 2;
  const outline = (grow: number) => {
    const half = BODY / 2 + grow;
    const tip = 4 - grow;
    c.beginPath();
    // How far up the sides stay straight, and how broad the tip is.
    const [side, tipWidth] = !front ? [0.62, 0.72] : long ? [0.5, 0.62] : [0.4, 0.72];
    c.moveTo(mid - half, h);
    c.bezierCurveTo(mid - half, h * side, mid - half * tipWidth, tip, mid, tip);
    c.bezierCurveTo(mid + half * tipWidth, tip, mid + half, h * side, mid + half, h);
    c.closePath();
  };
  outline(rim);
  c.fillStyle = shell;
  c.fill();
  // Rounded metal: darker at the sides, a soft light along the roof.
  const metal = c.createLinearGradient(mid - BODY / 2, 0, mid + BODY / 2, 0);
  metal.addColorStop(0, shade(fill, -0.22));
  metal.addColorStop(0.5, shade(fill, 0.3));
  metal.addColorStop(1, shade(fill, -0.22));
  outline(0);
  c.fillStyle = metal;
  c.fill();
  if (front) {
    // A wrap-around windscreen with a glint shows which way the train is going.
    const y = long ? 14 : 9.5;
    const deep = long ? 9.5 : 7.5;
    const wide = long ? 6 : 6.8;
    c.beginPath();
    c.moveTo(mid - wide, y + deep);
    c.bezierCurveTo(mid - wide, y + deep * 0.4, mid - wide * 0.55, y, mid, y);
    c.bezierCurveTo(mid + wide * 0.55, y, mid + wide, y + deep * 0.4, mid + wide, y + deep);
    c.quadraticCurveTo(mid, y + deep - 3.5, mid - wide, y + deep);
    c.closePath();
    c.fillStyle = '#0a0e18';
    c.fill();
    c.beginPath();
    c.moveTo(mid - wide * 0.62, y + deep * 0.62);
    c.quadraticCurveTo(mid - wide * 0.45, y + deep * 0.28, mid - wide * 0.1, y + deep * 0.18);
    c.lineWidth = 1.3;
    c.lineCap = 'round';
    c.strokeStyle = '#ffffff99';
    c.stroke();
  }
  return c.getImageData(0, 0, canvas.width, canvas.height);
}

/** The mark on badly delayed trains. */
function alarm(fill: string, edge: string): ImageData {
  const size = 22;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size * RATIO;
  const c = canvas.getContext('2d')!;
  c.scale(RATIO, RATIO);
  c.beginPath();
  c.arc(11, 11, 9, 0, Math.PI * 2);
  c.fillStyle = fill;
  c.fill();
  c.lineWidth = 2;
  c.strokeStyle = edge;
  c.stroke();
  c.fillStyle = edge;
  c.beginPath();
  c.roundRect(9.9, 5.8, 2.2, 6.6, 1.1);
  c.roundRect(9.9, 13.8, 2.2, 2.4, 1.1);
  c.fill();
  return c.getImageData(0, 0, canvas.width, canvas.height);
}

/** Drawn length in pixels at a zoom, and real length in km, whichever is longer on screen. */
const PIXELS = { long: 1, regional: 0.75, suburban: 0.6 };
const REAL = { long: 0.35, regional: 0.15, suburban: 0.12 };
const kmPerPixel = (zoom: number) => (78.27 * Math.cos((51 * Math.PI) / 180)) / 2 ** zoom;
function trainLength(kind: Train['kind'], zoom: number): number {
  const px = Math.min(44, 11 + Math.max(0, zoom - 5) * 6) * PIXELS[kind];
  return Math.max(px * kmPerPixel(zoom), REAL[kind]);
}

export interface HubMark { id: string; name: string; at: LngLat; level: 'heavy' | 'some' | 'fine'; count: number }

export class TrainMap {
  readonly gl: MapLibre;
  private theme: Theme;
  private ready = false;
  private turn = 0;
  private deep = false;
  private route: LngLat[] = [];
  private stops: Place[] = [];
  private me: LngLat | null = null;
  private hubs: HubMark[] = [];
  private solid = new SolidLayer();
  private painted = 0;
  private light = false;
  /** The heights each train lay on when last drawn. */
  private slopes = new Map<string, { heights: number[]; when: number }>();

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
      attributionControl: {
        compact: false,
        customAttribution:
          `${say('Trains')}: <a href="https://transitous.org/sources/" target="_blank" rel="noopener">Transitous</a>`,
      },
    });
    this.steer(false);
    this.gl.on('style.load', () => this.addLayers());
  }

  /** Turning and tilting by hand only makes sense in 3D. */
  private steer(on: boolean) {
    for (const hand of [this.gl.dragRotate, this.gl.touchPitch]) on ? hand.enable() : hand.disable();
    on ? this.gl.touchZoomRotate.enableRotation() : this.gl.touchZoomRotate.disableRotation();
  }

  private raise() {
    const gl = this.gl;
    if (this.deep && !gl.getSource('ground')) gl.addSource('ground', EXTRA.terrain);
    gl.setTerrain(this.deep ? { source: 'ground', exaggeration: RISE } : null);
    // In 3D, solid trains replace the painted ones. Their icons stay, unseen, so taps still find them.
    for (const id of ['halo', 'case', 'bodies', 'roof', 'joins']) gl.setLayoutProperty(id, 'visibility', this.deep ? 'none' : 'visible');
    for (const id of ['trains', 'rears']) gl.setPaintProperty(id, 'icon-opacity', this.deep ? 0 : 1);
    if (!this.deep) this.solid.set([]);
  }

  /** Real hills and a tilted view, on whatever map type is showing. */
  setDepth(on: boolean, move = true) {
    this.deep = on;
    this.steer(on);
    if (this.ready) this.raise();
    const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (move) this.gl.easeTo({ pitch: on ? TILT : 0, bearing: on ? this.gl.getBearing() : 0, duration: calm ? 0 : 1100 });
  }

  /** Simpler drawing: fewer pixels, and no shadows or glow. */
  setLight(on: boolean) {
    this.light = on;
    this.gl.setPixelRatio(on ? Math.min(devicePixelRatio, 1.25) : devicePixelRatio);
    if (this.ready) this.dim();
  }

  private dim() {
    for (const id of ['shadow', 'glow', 'trouble']) this.gl.setLayoutProperty(id, 'visibility', this.light ? 'none' : 'visible');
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
    for (const kind of ['long', 'regional', 'suburban'] as const)
      for (const key of ['ontime', 'late', 'verylate', 'unknown'] as const)
        for (const front of [true, false]) {
          const id = `${kind}-${key}-${front ? 'front' : 'rear'}`;
          const broad = key === 'late' || key === 'verylate';
          if (!gl.hasImage(id)) gl.addImage(id, cab(TRAIN[kind], rimOf(this.theme, kind, key), front, kind === 'long', broad ? 6 : 3.5), { pixelRatio: RATIO });
        }
    if (!gl.hasImage('alarm')) gl.addImage('alarm', alarm(c.verylate, c.edge), { pixelRatio: RATIO });
    for (const id of ['route', 'stops', 'stations', 'bodies', 'trains', 'rears', 'picked', 'ghost', 'me', 'hubs']) gl.addSource(id, { type: 'geojson', data: empty });

    gl.addLayer({ id: 'route', type: 'line', source: 'route', layout: { 'line-join': 'round', 'line-cap': 'round' }, paint: { 'line-color': c.route, 'line-width': 4, 'line-opacity': 0.75 } });
    gl.addLayer({ id: 'stations', type: 'circle', source: 'stations', minzoom: 7, paint: { 'circle-radius': 4, 'circle-color': c.edge, 'circle-stroke-color': c.text, 'circle-stroke-width': 1.5 } });
    gl.addLayer({ id: 'stops', type: 'circle', source: 'stops', paint: { 'circle-radius': 5, 'circle-color': c.edge, 'circle-stroke-color': c.route, 'circle-stroke-width': 3 } });
    gl.addLayer({ id: 'picked', type: 'circle', source: 'picked', paint: { 'circle-radius': 11, 'circle-color': c.pick, 'circle-stroke-color': c.text, 'circle-stroke-width': 2 } });
    const thick = (z5: number, z10: number, z15: number): ExpressionSpecification => ['interpolate', ['linear'], ['zoom'], 5, z5, 10, z10, 15, z15];
    const WIDTH = [5.2, 7.8, 12] as const;
    const scaled = (by: number, plus = 0) => thick(WIDTH[0] * by + plus, WIDTH[1] * by + plus, WIDTH[2] * by + plus);
    const livery = (change: (hex: string) => string): ExpressionSpecification =>
      ['match', ['get', 'kind'], 'long', change(TRAIN.long), 'regional', change(TRAIN.regional), change(TRAIN.suburban)];
    const broad = (base: number, wide: number): ExpressionSpecification => ['match', ['get', 'status'], ['late', 'verylate'], wide, base];
    const rims: ExpressionSpecification = ['interpolate', ['linear'], ['zoom'], 5, broad(WIDTH[0] * 1.35, WIDTH[0] * 1.6), 10, broad(WIDTH[1] * 1.35, WIDTH[1] * 1.6), 15, broad(WIDTH[2] * 1.35, WIDTH[2] * 1.6)];
    const sorted: { 'line-join': 'round'; 'line-sort-key': ExpressionSpecification } = { 'line-join': 'round', 'line-sort-key': ['get', 'delay'] };
    // A red glow under badly delayed trains, and an accent glow under the picked one.
    gl.addLayer({ id: 'trouble', type: 'circle', source: 'trains', filter: ['==', ['get', 'status'], 'verylate'], paint: { 'circle-radius': thick(15, 24, 40), 'circle-color': c.verylate, 'circle-opacity': 0.28, 'circle-blur': 0.75, 'circle-pitch-alignment': 'map' } });
    gl.addLayer({ id: 'glow', type: 'line', source: 'bodies', filter: ['==', ['get', 'picked'], true], layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': c.pick, 'line-width': scaled(1, 22), 'line-blur': 10, 'line-opacity': 0.6 } });
    gl.addLayer({ id: 'halo', type: 'line', source: 'bodies', filter: ['==', ['get', 'picked'], true], layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': c.pick, 'line-width': scaled(1.35, 6) } });
    // The train itself: shadow, pale shell, painted body, then light along the roof.
    gl.addLayer({ id: 'shadow', type: 'line', source: 'bodies', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': '#060a14', 'line-width': scaled(1.5, 1), 'line-blur': 4, 'line-opacity': 0.3, 'line-translate': [0, 2.5] } });
    gl.addLayer({ id: 'case', type: 'line', source: 'bodies', layout: sorted, paint: { 'line-color': ['get', 'rim'], 'line-width': rims } });
    gl.addLayer({ id: 'bodies', type: 'line', source: 'bodies', layout: sorted, paint: { 'line-color': livery((hex) => shade(hex, -0.14)), 'line-width': scaled(1) } });
    gl.addLayer({ id: 'roof', type: 'line', source: 'bodies', layout: sorted, paint: { 'line-color': livery((hex) => shade(hex, 0.32)), 'line-width': scaled(0.62), 'line-blur': scaled(0.26) } });
    // Joins between carriages, once there is room to see them.
    gl.addLayer({ id: 'joins', type: 'line', source: 'bodies', minzoom: 8, layout: sorted, paint: { 'line-color': ['match', ['get', 'kind'], 'regional', '#ffffff', '#30384a'], 'line-width': scaled(1), 'line-dasharray': [0.14, 1.9], 'line-opacity': ['interpolate', ['linear'], ['zoom'], 8, 0, 9, 0.9] } });
    gl.addLayer(this.solid);
    const end = (id: string, source: string, side: string): Parameters<MapLibre['addLayer']>[0] => ({
      id,
      type: 'symbol',
      source,
      layout: {
        'icon-image': ['concat', ['get', 'kind'], '-', ['get', 'status'], `-${side}`],
        'icon-anchor': 'bottom',
        'icon-rotate': ['get', 'bearing'],
        'icon-rotation-alignment': 'map',
        'icon-pitch-alignment': 'map',
        'icon-allow-overlap': true,
        'icon-ignore-placement': true,
        'icon-size': scaled(1 / BODY),
        // Late trains draw on top.
        'symbol-sort-key': ['get', 'delay'],
      },
    });
    gl.addLayer(end('rears', 'rears', 'rear'));
    gl.addLayer(end('trains', 'trains', 'front'));
    gl.addLayer({
      id: 'alarms',
      type: 'symbol',
      source: 'trains',
      filter: ['==', ['get', 'status'], 'verylate'],
      layout: { 'icon-image': 'alarm', 'icon-offset': [13, -13], 'icon-size': thick(0.72, 0.85, 1), 'icon-allow-overlap': true, 'icon-ignore-placement': true, 'symbol-sort-key': ['get', 'delay'] },
    });
    gl.addLayer({
      id: 'labels',
      type: 'symbol',
      source: 'trains',
      minzoom: 6.5,
      layout: { 'text-field': ['format', ['get', 'name'], {}, ['get', 'late'], { 'text-color': ['match', ['get', 'status'], 'verylate', c.verylate, c.lateText] }, ['get', 'note'], { 'font-scale': 0.88 }], 'text-font': ['Noto Sans Regular'], 'text-size': 12, 'text-offset': [0, 1.5], 'text-anchor': 'top', 'text-optional': true, 'symbol-sort-key': ['-', 0, ['get', 'delay']] },
      paint: { 'text-color': c.text, 'text-halo-color': c.edge, 'text-halo-width': 1.6 },
    });
    gl.addLayer({ id: 'ghost', type: 'circle', source: 'ghost', paint: { 'circle-radius': 9, 'circle-color': c.pick, 'circle-stroke-color': c.text, 'circle-stroke-width': 3 } });
    // Big stations, on the Disruptions page only. The number is how many trains are in trouble there.
    gl.addLayer({ id: 'hubs', type: 'circle', source: 'hubs', paint: { 'circle-radius': ['match', ['get', 'level'], 'fine', 7, 15], 'circle-color': ['match', ['get', 'level'], 'heavy', c.verylate, 'some', c.late, c.ontime], 'circle-stroke-color': c.edge, 'circle-stroke-width': 3 } });
    gl.addLayer({ id: 'hubcount', type: 'symbol', source: 'hubs', layout: { 'text-field': ['get', 'count'], 'text-font': ['Noto Sans Bold'], 'text-size': 13, 'text-allow-overlap': true, 'text-ignore-placement': true }, paint: { 'text-color': this.theme === 'dark' ? '#0b0f19' : '#ffffff' } });
    gl.addLayer({ id: 'me', type: 'circle', source: 'me', paint: { 'circle-radius': 7, 'circle-color': c.text, 'circle-stroke-color': c.edge, 'circle-stroke-width': 3 } });
    // Light from the upper left, so the sides of trains and houses stand apart from their roofs.
    gl.setLight({ anchor: 'viewport', color: '#ffffff', intensity: 0.32, position: [1.3, 215, 32] });
    this.ready = true;
    this.raise();
    this.dim();
    this.setRoute(this.route, this.stops);
    this.setMe(this.me);
    this.setHubs(this.hubs);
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

  /** How long a train is drawn right now, in km. */
  private lengthOf(kind: Train['kind']): number {
    const zoom = this.gl.getZoom();
    // Seen at an angle, trains look shorter, so they are drawn longer from far away.
    return trainLength(kind, zoom) * (this.deep ? Math.max(1, 1.9 - Math.max(0, zoom - 5) * 0.15) : 1);
  }

  /** Where the front of a train is drawn. */
  frontAt(t: Train, now: number): LngLat {
    const total = t.dist[t.dist.length - 1];
    return along(t.path, t.dist, total ? frontOf(t, now, this.lengthOf(t.kind)) / total : 0).at;
  }

  /** `alone` marks a train the map has not loaded, so it has no body to draw. */
  drawTrains(trains: Train[], now: number, pickedId: string | null, alone: LngLat | null, all = true) {
    // Solid trains move every frame. What the map draws itself, such as labels, takes longer, so it follows less often.
    const tick = performance.now();
    const paint = all || tick - this.painted > (this.deep ? 60 : 30);
    if (!paint && !this.deep) return;
    if (paint) this.painted = tick;
    const zoom = this.gl.getZoom();
    const bodies: Feature[] = [];
    const heads: Feature[] = [];
    const rears: Feature[] = [];
    const solid: SolidTrain[] = [];
    // As wide as the painted trains look on the flat map.
    const width = kmPerPixel(zoom) * Math.min(12, 5.2 + Math.max(0, zoom - 5) * 0.65);
    for (const t of trains) {
      const length = this.lengthOf(t.kind);
      const line = bodyOf(t, now, length);
      const head = line[line.length - 1];
      const properties = { id: t.id, name: t.name, status: statusOf(t.delay), kind: t.kind, rim: rimOf(this.theme, t.kind, statusOf(t.delay)), late: (t.delay ?? 0) >= 6 ? ` +${t.delay}` : '', bearing: bearingOf(line[line.length - 2], head) ?? positionOf(t, now).bearing, delay: t.delay ?? -100, picked: t.id === pickedId, note: zoom >= 11 ? standing(t, now) : '' };
      bodies.push({ type: 'Feature', properties, geometry: { type: 'LineString', coordinates: line } });
      heads.push({ type: 'Feature', properties, geometry: { type: 'Point', coordinates: head } });
      if (this.deep)
        solid.push({ slices: coaches(line, width, t.kind === 'long', zoom >= (this.light ? 13 : 8.5)), side: TRAIN[t.kind], roof: shade(TRAIN[t.kind], -0.1), band: statusOf(t.delay) === 'ontime' ? shade(TRAIN[t.kind], -0.05) : properties.rim, heights: this.rest(t, now, length) });
      rears.push({ type: 'Feature', properties: { ...properties, bearing: bearingOf(line[1], line[0]) ?? properties.bearing + 180 }, geometry: { type: 'Point', coordinates: line[0] } });
    }
    if (this.slopes.size > 400) this.slopes.clear();
    if (this.deep && this.ready) this.solid.set(solid);
    if (!paint) return;
    this.set('bodies', { type: 'FeatureCollection', features: bodies });
    this.set('rears', { type: 'FeatureCollection', features: rears });
    this.set('trains', { type: 'FeatureCollection', features: heads });
    this.set('picked', alone ? { type: 'FeatureCollection', features: [{ type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: alone } }] } : empty);
  }

  /**
   * Heights of the track under a train. They are measured at fixed places along the line, so the train
   * glides over them, and ease towards new values, so nothing jumps when finer heights load.
   */
  private rest(t: Train, now: number, length: number): number[] {
    const total = t.dist[t.dist.length - 1];
    if (!(total > 0)) return [0, 0];
    const front = frontOf(t, now, length);
    const tail = Math.max(0, front - length);
    // Steps of 25 m, or longer ones in powers of two for the oversized trains seen from far away.
    const step = 0.025 * 2 ** Math.max(0, Math.ceil(Math.log2((front - tail) / 0.6)));
    const bridge = Math.max(2, Math.round(0.3 / step));
    const first = Math.floor(tail / step) - bridge;
    const count = Math.ceil(front / step) + bridge - first + 1;
    const line = trackHeights(Array.from({ length: count }, (_, i) => this.gl.queryTerrainElevation(along(t.path, t.dist, ((first + i) * step) / total).at) ?? 0), bridge);
    const at = (d: number) => {
      const x = Math.min(count - 1.001, Math.max(0, d / step - first));
      const k = Math.floor(x);
      return line[k] + (line[k + 1] - line[k]) * (x - k);
    };
    const goal = Array.from({ length: 17 }, (_, i) => at(tail + ((front - tail) * i) / 16));
    const when = performance.now();
    const last = this.slopes.get(t.id);
    const near = last && goal.every((h, i) => Math.abs(h - last.heights[i]) < 40);
    const by = near ? 1 - Math.exp((last.when - when) / 250) : 1;
    const heights = last ? goal.map((h, i) => last.heights[i] + (h - last.heights[i]) * by) : goal;
    this.slopes.set(t.id, { heights, when });
    return heights;
  }

  /** Where the selected train will be at the time chosen on the slider. */
  setGhost(at: LngLat | null) {
    this.set('ghost', at ? { type: 'FeatureCollection', features: [{ type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: at } }] } : empty);
  }

  setHubs(hubs: HubMark[]) {
    this.hubs = hubs;
    this.set('hubs', { type: 'FeatureCollection', features: hubs.map((h) => ({ type: 'Feature', properties: { level: h.level, count: h.level === 'fine' ? '' : String(h.count), id: h.id, name: h.name }, geometry: { type: 'Point', coordinates: h.at } })) });
  }

  setMe(at: LngLat | null) {
    this.me = at;
    this.set('me', at ? { type: 'FeatureCollection', features: [{ type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: at } }] } : empty);
  }

  /** The tracks in the map tiles already loaded, to check where trains run. */
  rails(): Rails {
    const out: Rails = { main: [], city: [] };
    const tiles = Object.entries(this.gl.getStyle()?.sources ?? {}).find(([, s]) => s.type === 'vector')?.[0];
    if (!tiles) return out;
    for (const f of this.gl.querySourceFeatures(tiles, { sourceLayer: 'transportation', filter: ['in', ['get', 'class'], ['literal', ['rail', 'transit']]] })) {
      const g = f.geometry;
      const lines = g.type === 'LineString' ? [g.coordinates] : g.type === 'MultiLineString' ? g.coordinates : [];
      const kind = f.properties.subclass ?? f.properties.class;
      if (kind === 'rail') out.main.push(...(lines as LngLat[][]));
      else if (kind === 'light_rail' || kind === 'subway' || kind === 'tram' || kind === 'transit') out.city.push(...(lines as LngLat[][]));
    }
    return out;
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

  /** Everything a tap could mean: the nearest train, others almost as near, and a station if it is as close. */
  hits(point: { x: number; y: number }): { trains: string[]; station?: { id: string; name: string } } {
    if (!this.ready) return { trains: [] };
    const r = 16;
    const near = this.gl.queryRenderedFeatures([[point.x - r, point.y - r], [point.x + r, point.y + r]], { layers: ['trains', 'hubs', 'stops', 'stations'] })
      .map((f) => {
        const p = this.gl.project((f.geometry as GeoJSON.Point).coordinates as LngLat);
        return { f, away: Math.hypot(p.x - point.x, p.y - point.y) - (f.layer.id === 'trains' ? 6 : 0) };
      }).sort((a, b) => a.away - b.away);
    if (!near.length) return { trains: [] };
    const close = near.filter((n) => n.away <= near[0].away + 9);
    const stop = close.find((n) => n.f.layer.id !== 'trains')?.f.properties;
    return {
      trains: [...new Set(close.filter((n) => n.f.layer.id === 'trains').map((n) => String(n.f.properties.id)))].slice(0, 6),
      station: stop && { id: stop.id, name: stop.name },
    };
  }

  /** Nearest train or station under a finger-sized area. */
  hit(point: { x: number; y: number }): { train?: string; station?: { id: string; name: string } } | null {
    if (!this.ready) return null;
    const r = 16;
    const found = this.gl.queryRenderedFeatures(
      [[point.x - r, point.y - r], [point.x + r, point.y + r]],
      { layers: ['trains', 'hubs', 'stops', 'stations'] },
    );
    const away = (f: (typeof found)[number]) => {
      const p = this.gl.project((f.geometry as GeoJSON.Point).coordinates as LngLat);
      return Math.hypot(p.x - point.x, p.y - point.y);
    };
    const nearest = (layers: string[]) =>
      found.filter((f) => layers.includes(f.layer.id)).sort((a, b) => away(a) - away(b))[0];
    const train = nearest(['trains']);
    const stop = nearest(['hubs']) ?? nearest(['stops', 'stations']);
    if (train && (!stop || away(train) <= away(stop) + 6)) return { train: train.properties.id };
    return stop ? { station: { id: stop.properties.id, name: stop.properties.name } } : null;
  }
}

/** Direction from one point to another, so each end of a train sits square on its body. */
function bearingOf(a: LngLat, b: LngLat): number | null {
  const east = (b[0] - a[0]) * Math.cos((a[1] * Math.PI) / 180);
  const north = b[1] - a[1];
  return Math.hypot(east, north) < 1e-7 ? null : (Math.atan2(east, north) * 180) / Math.PI;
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
