// Runs the built site against a stand-in for Transitous. Never call the live service from tests.
import assert from 'node:assert/strict';
import { GeoJSONVT } from '@maplibre/geojson-vt';
import { fromGeojsonVt } from '@maplibre/vt-pbf';
import { mkdirSync } from 'node:fs';
import { crc32, deflateSync } from 'node:zlib';
import { chromium } from 'playwright-core';
import { preview } from 'vite';

const C = { 'Berlin Hbf': [52.525, 13.369], 'Hamburg Hbf': [53.553, 10.007], 'München Hbf': [48.14, 11.558], 'Köln Hbf': [50.943, 6.959], 'Frankfurt (Main) Hbf': [50.107, 8.663], 'Leipzig Hbf': [51.345, 12.382], 'Hannover Hauptbahnhof': [52.377, 9.741], 'Stuttgart Hbf': [48.784, 9.182], 'Nürnberg Hbf': [49.446, 11.082], 'Dresden Hauptbahnhof': [51.04, 13.732], 'Erfurt Hbf': [50.972, 11.038], 'S Potsdam Hauptbahnhof': [52.3915, 13.0667], 'Magdeburg Hbf': [52.1305, 11.627], 'Würzburg Hbf': [49.802, 9.936], 'Dortmund Hbf': [51.518, 7.459], 'Karlsruhe Hbf': [48.994, 8.4] };
const names = Object.keys(C);
const BASE = Math.floor(Date.now() / 1000) * 1000;
const iso = (min) => new Date(BASE + min * 60000).toISOString();
const spot = (name, extra = {}) => ({ name, stopId: `de-DELFI_${name}`, lat: C[name][0], lon: C[name][1], ...extra });
function encode(points, precision) {
  let out = '', prev = [0, 0];
  for (const p of points) p.forEach((v, i) => {
    const now = Math.round(v * 10 ** precision); let n = now - prev[i]; prev[i] = now;
    n = n < 0 ? -2 * n - 1 : 2 * n;
    while (n >= 32) { out += String.fromCharCode((32 | (n % 32)) + 63); n = Math.floor(n / 32); }
    out += String.fromCharCode(n + 63);
  });
  return out;
}
function curve(a, b, precision) {
  const pts = Array.from({ length: 30 }, (_, i) => { const t = i / 29, w = Math.sin(t * Math.PI) * 0.12; return [a[0] + (b[0] - a[0]) * t + w, a[1] + (b[1] - a[1]) * t - w]; });
  return encode(pts, precision);
}
const DELAYS = [0, 2, 26, 8, 0, 1, 47, 3, 12, 0, 0, 5];
let trackStart = 0;
const soon = (min) => new Date(trackStart + min * 60_000).toISOString();
let down = false, twins = false, tracks = false;
// Two ways between the same places, as in Hamburg: the main line swings west, the S-Bahn east.
const swing = (by, from = 0, to = 1, shift = 0) => Array.from({ length: 41 }, (_, i) => { const t = from + ((to - from) * i) / 40; return [10.01 + shift + by * Math.sin(Math.max(0, Math.min(1, (t - 0.2) / 0.6)) * Math.PI), 53.56 - t * 0.05]; });
const HAMBURG = () => { const [a, b] = [swing(0)[0], swing(0)[40]]; return [{ name: 'Hamburg Hbf', stopId: 'hh', lon: a[0], lat: a[1] }, { name: 'Hamburg-Harburg', stopId: 'hb', lon: b[0], lat: b[1] }]; };
const HUBS = { 'Berlin Hbf': [13.3695, 52.5256], 'Hamburg Hbf': [10.0069, 53.5527], 'Hannover Hbf': [9.741, 52.3768], 'Köln Hbf': [6.9587, 50.943], 'Frankfurt (Main) Hbf': [8.6638, 50.1071], 'Leipzig Hbf': [12.382, 51.3455], 'Stuttgart Hbf': [9.1833, 48.7852], 'München Hbf': [11.5576, 48.1406] };
/** A made-up piece of hilly ground, in the format of the real height tiles. */
function hills() {
  const n = 512, raw = Buffer.alloc(n * (n * 3 + 1));
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const m = 32768 + 700 + 14 * Math.sin((x / n) * Math.PI * 4) * Math.cos((y / n) * Math.PI * 4) - (x % 32 < 5 ? 9 : 0), at = y * (n * 3 + 1) + 1 + x * 3;
    raw[at] = m >> 8; raw[at + 1] = m & 255; raw[at + 2] = (m % 1) * 256;
  }
  const chunk = (type, data) => { const body = Buffer.concat([Buffer.from(type), data]), out = Buffer.alloc(body.length + 8); out.writeUInt32BE(data.length); body.copy(out, 4); out.writeUInt32BE(crc32(body), body.length + 4); return out; };
  const head = Buffer.alloc(13); head.writeUInt32BE(n, 0); head.writeUInt32BE(n, 4); head.set([8, 2, 0, 0, 0], 8);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}
const GROUND = hills();
const seen = [];
const asked = [];
// A grey tile stands in for photos and railway lines.
const TILE = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkmL6zHgAEVgHvZ5KQ3QAAAABJRU5ErkJggg==', 'base64');

function segments(q) {
  const precision = +q.get('precision'), out = [];
  const add = (id, name, mode, a, b, i, live = true) => {
    const d = live ? DELAYS[i % DELAYS.length] : 0, start = -(5 + (i * 7) % 40), end = 6 + (i * 5) % 35;
    out.push({ trips: [{ tripId: id, displayName: name }], mode, from: spot(a), to: spot(b), departure: iso(start), arrival: iso(end), scheduledDeparture: iso(start - d), scheduledArrival: iso(end - d), realTime: live, polyline: curve(C[a], C[b], precision) });
  };
  if (tracks) {
    const [from, to] = HAMBURG();
    return [{ trips: [{ tripId: 't_de-DELFI_1271', displayName: 'ICE 1271' }], mode: 'HIGHSPEED_RAIL', from, to, departure: soon(-3), arrival: soon(3), scheduledDeparture: soon(-3), scheduledArrival: soon(3), realTime: true, polyline: encode(swing(0.006).map(([x, y]) => [y, x]), precision) },
      { trips: [{ tripId: 't_de-DELFI_70', displayName: 'RE70' }], mode: 'REGIONAL_RAIL', from, to, departure: soon(2), arrival: soon(9), scheduledDeparture: soon(2), scheduledArrival: soon(9), realTime: true, polyline: encode(swing(-0.006).map(([x, y]) => [y, x]), precision) },
      { trips: [{ tripId: 't_de-DELFI_s3', displayName: 'S3' }], mode: 'SUBURBAN', from, to, departure: soon(-3.4), arrival: soon(4), scheduledDeparture: soon(-11.4), scheduledArrival: soon(-4), realTime: true, polyline: encode(swing(0.006).map(([x, y]) => [y, x]), precision) }];
  }
  let i = 0;
  for (const a of names) for (const b of names) if (a < b && (i++ % 2 === 0)) add(`t_de-DELFI_${i}`, `ICE ${700 + i}`, 'HIGHSPEED_RAIL', a, b, i, i % 9 !== 0);
  add('t_de-DELFI_641', 'ICE 641', 'HIGHSPEED_RAIL', 'Magdeburg Hbf', 'S Potsdam Hauptbahnhof', 2);
  add('t_nl-OpenOV_641', 'ICE 641', 'HIGHSPEED_RAIL', 'Magdeburg Hbf', 'S Potsdam Hauptbahnhof', 2, false);
  if (twins) add('t_de-DELFI_twin', 'ICE 1641', 'HIGHSPEED_RAIL', 'Magdeburg Hbf', 'S Potsdam Hauptbahnhof', 2);
  add('plane', 'BQ1951', 'AIRPLANE', 'Berlin Hbf', 'München Hbf', 1);
  if (+q.get('zoom') >= 7) add('t_de-DELFI_re1', 'RE1 (73745)', 'REGIONAL_RAIL', 'S Potsdam Hauptbahnhof', 'Berlin Hbf', 3);
  return out;
}
function trip() {
  if (tracks) {
    const [from, to] = HAMBURG();
    return { legs: [{ mode: 'HIGHSPEED_RAIL', from: { ...from, departure: soon(-3), scheduledDeparture: soon(-3) }, to: { ...to, arrival: soon(3), scheduledArrival: soon(3) }, intermediateStops: [], realTime: true, displayName: 'ICE 1271', legGeometry: { points: encode(swing(0.006).map(([x, y]) => [y, x]), 6), precision: 6 } }] };
  }
  const live = { arrivalTimestampReason: 'PREDICTED', departureTimestampReason: 'PREDICTED' };
  const route = ['Köln Hbf', 'Dortmund Hbf', 'Hannover Hauptbahnhof', 'Magdeburg Hbf', 'S Potsdam Hauptbahnhof', 'Berlin Hbf'];
  const plan = [-240, -170, -80, -22, 12, 32];
  const stops = route.map((n, i) => spot(n, { ...live, ...(i && { arrival: iso(plan[i]), scheduledArrival: iso(plan[i] - 26) }), ...(i < 5 && { departure: iso(plan[i] + 2), scheduledDeparture: iso(plan[i] + 2 - 26) }), scheduledTrack: '7', track: i === 5 ? '11' : '7', cancelled: i === 1 }));
  return { legs: [{ mode: 'HIGHSPEED_RAIL', from: stops[0], to: stops[5], intermediateStops: stops.slice(1, 5), realTime: true, agencyName: 'DB Fernverkehr AG', displayName: 'ICE 641', cancelled: false, legGeometry: { points: encode(route.map((n) => C[n]), 6), precision: 6 }, alerts: [{ headerText: 'Repairs on the line <b>near Hannover</b>' }] }] };
}
function second() {
  const live = { arrivalTimestampReason: 'PREDICTED', departureTimestampReason: 'PREDICTED' };
  const from = spot('Berlin Hbf', { ...live, departure: iso(36), scheduledDeparture: iso(36), track: '14', scheduledTrack: '11' });
  return { legs: [{ mode: 'REGIONAL_RAIL', from, to: spot('S Potsdam Hauptbahnhof', { ...live, arrival: iso(70), scheduledArrival: iso(70) }), intermediateStops: [], realTime: true, agencyName: 'ODEG', displayName: 'RE1' }] };
}
/** Eight stations in different states, from chaos in Köln to calm in München. */
function hubRows(id) {
  const [off, late, moved] = { 'hub_Köln Hbf': [4, 3, 1], 'hub_Hamburg Hbf': [1, 2, 1], 'hub_Hannover Hbf': [0, 3, 0], 'hub_München Hbf': [0, 0, 0] }[id] ?? [0, 1, 1];
  return { stopTimes: Array.from({ length: 20 }, (_, i) => {
    const delay = i >= off && i < off + late ? 34 : 1;
    const track = i >= 10 && i < 10 + moved ? '3' : '8';
    return { place: spot('Berlin Hbf', { departure: iso(i * 4 + delay), scheduledDeparture: iso(i * 4), departureTimestampReason: 'PREDICTED', track, scheduledTrack: '8' }), mode: 'HIGHSPEED_RAIL', realTime: true, headsign: ['Basel SBB', 'Dortmund Hbf', 'Dresden Hbf'][i % 3], tripTo: spot('Köln Hbf'), agencyName: 'DB', tripId: `${id}${i}`, tripShortName: `${id}${i}`, displayName: `ICE ${id.length * 40 + i}`, cancelled: false, tripCancelled: i < off };
  }) };
}
function boardRows(q) {
  const row = (tripId, displayName, mode, to, min, delay, extra = {}) => ({ place: spot('Berlin Hbf', { departure: iso(min + delay), scheduledDeparture: iso(min), arrival: iso(min + delay), scheduledArrival: iso(min), departureTimestampReason: 'PREDICTED', arrivalTimestampReason: 'PREDICTED', track: '11', scheduledTrack: '11' }), mode, realTime: true, headsign: to, tripFrom: spot('Hamburg Hbf'), tripTo: spot('Köln Hbf'), agencyName: 'DB', tripId, tripShortName: tripId, displayName, cancelled: false, tripCancelled: false, ...extra });
  const rows = [row('a', 'ICE 641', 'HIGHSPEED_RAIL', 'S Ostbahnhof (Berlin)', 3, 26), row('b', 'RE1', 'REGIONAL_RAIL', 'Frankfurt (Oder), Bahnhof', 8, 0), row('c', 'IC 2015', 'LONG_DISTANCE', 'Dresden Hauptbahnhof', 14, 0, { cancelled: true, tripCancelled: true }), row('d', 'S5', 'SUBURBAN', 'Westkreuz', 16, 2)];
  rows[1].place.track = '14';
  return { stopTimes: rows, place: spot('Berlin Hbf'), arriveBy: q.get('arriveBy') };
}

const server = await preview({ preview: { port: 4179, strictPort: true }, logLevel: 'error' });
const browser = await chromium.launch({ executablePath: process.env.CHROME ?? '/usr/bin/google-chrome', args: ['--no-sandbox', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const shots = process.env.SHOTS;
if (shots) mkdirSync(shots, { recursive: true });

// One layer of each sort from OpenFreeMap's styles, to check that our recolouring stays valid.
const line = ['match', ['geometry-type'], ['LineString', 'MultiLineString'], true, false];
const road = (id, cls, extra) => ({ id, type: 'line', source: 'openmaptiles', 'source-layer': 'transportation', filter: ['all', line, ['==', ['get', 'class'], cls]], layout: { 'line-cap': 'round' }, paint: { 'line-color': ['interpolate', ['linear'], ['zoom'], 5.8, 'hsla(0,0%,85%,0.53)', 6, '#fff'], 'line-width': 2 }, ...extra });
const area = (id, layer, paint) => ({ id, type: 'fill', source: 'openmaptiles', 'source-layer': layer, paint });
const MAP_STYLE = {
  version: 8,
  sources: { ne2_shaded: { type: 'raster', tileSize: 256, maxzoom: 6, tiles: ['https://tiles.openfreemap.org/n/{z}/{x}/{y}.png'] }, openmaptiles: { type: 'vector', tiles: ['https://tiles.openfreemap.org/p/{z}/{x}/{y}.pbf'], maxzoom: 14 } },
  layers: [
    { id: 'background', type: 'background', paint: { 'background-color': '#eee' } },
    area('water', 'water', { 'fill-antialias': true, 'fill-color': '#ccc' }),
    area('landcover_wood', 'landcover', { 'fill-color': '#222', 'fill-pattern': 'wood-pattern', 'fill-translate': [0, 0] }),
    area('building', 'building', { 'fill-color': '#eee', 'fill-outline-color': '#ddd' }),
    road('highway_motorway_subtle', 'motorway', { maxzoom: 6 }), road('highway_minor', 'minor', { minzoom: 8 }), road('railway', 'rail', { minzoom: 13 }),
    { id: 'boundary_2', type: 'line', source: 'openmaptiles', 'source-layer': 'boundary', paint: { 'line-color': '#aaa', 'line-dasharray': [1, 1] } },
    { id: 'label_city', type: 'symbol', source: 'openmaptiles', 'source-layer': 'place', layout: { 'text-field': ['get', 'name_en'], 'text-font': ['Noto Sans Regular'] }, paint: { 'text-color': '#000', 'text-halo-blur': 1 } },
  ],
};

const TRACKS = new GeoJSONVT({ type: 'FeatureCollection', features: [
  ...[swing(-0.006), swing(-0.006, 0, 1, 0.00008)].map((line) => ({ line, properties: { class: 'rail', subclass: 'rail' } })), { line: swing(0.006, 0.15, 0.85), properties: { class: 'transit', subclass: 'light_rail' } },
].map(({ line, properties }) => ({ type: 'Feature', properties, geometry: { type: 'LineString', coordinates: line } })) }, { maxZoom: 14, indexMaxZoom: 0, tolerance: 1, extent: 4096, buffer: 64 });
/** A map tile with those tracks, in the real tile format. */
function trackTile(path) {
  const [z, x, y] = path.match(/\d+/g).map(Number);
  const tile = TRACKS.getTile(z, x, y);
  return Buffer.from(fromGeojsonVt(tile ? { transportation: tile } : {}));
}

async function start(size, hash = '', extra = {}) {
  const context = await browser.newContext({ viewport: size, deviceScaleFactor: shots ? 2 : 1, hasTouch: size.width < 500, colorScheme: size.width < 500 ? 'light' : 'dark', geolocation: { longitude: 13.2, latitude: 52.45 }, permissions: ['geolocation'], locale: extra.locale ?? 'en-US', serviceWorkers: extra.offline ? 'allow' : 'block' });
  if (!extra.guide) await context.addInitScript(() => { localStorage.setItem('guide', 'done'); });
  if (!extra.power) await context.addInitScript(() => { localStorage.setItem('power', 'full'); });
  await context.addInitScript((theme) => { if (!localStorage.getItem('theme')) localStorage.setItem('theme', theme); }, size.width < 500 ? 'light' : 'dark');
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error' && /layer|paint|layout|sprite.*missing|expected/i.test(m.text())) errors.push(m.text()); });
  const STYLE = hash === '#style' || tracks ? MAP_STYLE : null;
  await page.route('**/history.json', (route) => route.fulfill({ json: { from: '2026-09-01', to: '2026-11-30', stations: ['Berlin Hauptbahnhof', 'Hannover Hbf'], trains: { 'ICE 641': [[0, 80, 45, 5, 7, 31], [1, 80, 20, 4, 3, 18]] } } }));
  await page.route(/^https:/, (route) => {
    const url = new URL(route.request().url()), q = url.searchParams;
    if (STYLE && url.pathname.startsWith('/styles/')) return route.fulfill({ json: STYLE, headers: { 'access-control-allow-origin': '*' } });
    if (tracks && url.pathname.endsWith('.pbf') && url.pathname.startsWith('/p/')) return route.fulfill({ body: trackTile(url.pathname), contentType: 'application/x-protobuf', headers: { 'access-control-allow-origin': '*' } });
    if (url.host !== 'api.transitous.org') {
      asked.push(url.href);
      if (/mapterhorn/.test(url.host)) return route.fulfill({ body: GROUND, contentType: 'image/png', headers: { 'access-control-allow-origin': '*' } });
      if (/eox|openrailwaymap/.test(url.host)) return route.fulfill({ body: TILE, contentType: 'image/png', headers: { 'access-control-allow-origin': '*' } });
      return route.abort();
    }
    seen.push(url.pathname + url.search);
    if (down) return route.fulfill({ status: 503, body: 'down' });
    const json = url.pathname.endsWith('/map/trips') ? segments(q) : url.pathname.endsWith('/trip') ? (q.get('tripId') === 'b' ? second() : trip()) : url.pathname.endsWith('/stoptimes') ? (q.get('mode').includes('SUBURBAN') ? boardRows(q) : hubRows(q.get('stopId')))
      : url.pathname.endsWith('/geocode') && HUBS[q.get('text')] && q.get('text') !== 'Berlin Hbf' ? [{ type: 'STOP', name: q.get('text'), id: `hub_${q.get('text')}`, lat: HUBS[q.get('text')][1], lon: HUBS[q.get('text')][0], country: 'DE', modes: ['HIGHSPEED_RAIL'] }]
      : [{ type: 'STOP', name: 'Berlin Hbf', id: 'de-DELFI_Berlin Hbf', lat: 52.525, lon: 13.369, country: 'DE', modes: ['HIGHSPEED_RAIL'], areas: [{ name: 'Berlin', default: true }] }, { type: 'STOP', name: 'Hauptbahnhof Süd', id: 'x', lat: 48.14, lon: 11.55, country: 'DE', modes: ['SUBURBAN'], areas: [{ name: 'München', default: true }] }, { type: 'STOP', name: 'Bus only', id: 'y', lat: 1, lon: 1, country: 'DE', modes: ['BUS'] }];
    return route.fulfill({ json, headers: { 'access-control-allow-origin': '*' } });
  });
  await page.goto(`http://localhost:4179/${hash}`);
  return { page, errors, shot: (name) => shots && page.screenshot({ path: `${shots}/${name}.png` }) };
}

let failed = false;
try {
  for (const [label, size] of [['phone', { width: 390, height: 844 }], ['desktop', { width: 1280, height: 800 }]].filter(() => !process.env.QUICK)) {
    const { page, errors, shot } = await start(size);
    const text = (t) => page.locator('#sheet').getByText(t).first().waitFor({ timeout: 8000 });
    await text(/^In Germany now/);
    await page.waitForTimeout(1500);
    await shot(`${label}-home`);
    await page.locator('.credit').scrollIntoViewIfNeeded();
    await shot(`${label}-credit`);

    await page.fill('#query', 'ice641');
    assert.equal(await page.locator('#results .row').count(), 1, 'the two copies of ICE 641 are merged');
    await page.press('#query', 'Enter');
    await text(/Next stop Potsdam Hbf/);
    await text('+26 min');
    await text('Stop cancelled');
    await text('Platform 11, not 7');
    await text('Repairs on the line <b>near Hannover</b>');
    const line = page.getByRole('button', { name: 'Late 60% of the time at Berlin Hbf' });
    assert.ok(await line.isVisible(), 'the past is summed up near the top');
    const spot = await line.boundingBox();
    assert.ok(spot.y + spot.height < size.height - 60, 'and seen without scrolling');
    await text('At Berlin Hbf, on 80 days from September to November.');
    await page.waitForTimeout(1500);
    await shot(`${label}-train`);
    await page.locator('.past').scrollIntoViewIfNeeded();
    await shot(`${label}-past`);
    await page.locator('.body').first().evaluate((node) => { node.scrollTop = 0; });
    assert.match(page.url(), /#train=t_de-DELFI_641/);
    // Look ahead on the route slider, then come back.
    const slider = page.getByRole('slider');
    await slider.evaluate((node) => { node.value = node.max; node.dispatchEvent(new Event('input', { bubbles: true })); node.dispatchEvent(new Event('change', { bubbles: true })); });
    await text(/^At \d\d:\d\d at Berlin Hbf/);
    await page.getByRole('button', { name: 'Back to now' }).click();
    await text('Drag the train to look ahead');

    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await page.getByRole('button', { name: 'Remove from saved' }).waitFor();

    await page.getByRole('button', { name: 'Ride along' }).click();
    await text(/in \d+ min, averaging \d+ km\/h/);
    await page.waitForTimeout(3500);
    await shot(`${label}-ride`);
    await page.getByRole('button', { name: 'Leave ride' }).click();
    await text(/Next stop Potsdam Hbf/);
    await page.waitForTimeout(1200);

    await page.getByRole('button', { name: 'Follow' }).click();
    await page.getByRole('button', { name: 'Following' }).waitFor();

    await page.fill('#query', 'Berlin');
    await page.locator('#results b', { hasText: 'Berlin Hbf' }).click();
    await shot(`${label}-flip`);
    await text('Frankfurt (Oder)');
    await text('Platform 14, not 11');
    await text('Cancelled');
    await page.waitForTimeout(3000);
    assert.equal(await page.locator('.row .flaps').evaluateAll((all) => all.filter((f) => [...f.querySelectorAll('i')].map((i) => i.textContent).join('') !== f.querySelector('.sr').textContent).length), 0, 'every flap settles');
    await shot(`${label}-station`);
    await page.getByRole('button', { name: 'Arrivals' }).click();
    await text('from Hamburg Hbf');

    await page.goBack();
    await text(/Next stop Potsdam Hbf/);

    // Share an arrival, log the trip, guess the delay, then check a connection.
    await page.evaluate(() => { navigator.share = async (data) => { window.sharedLink = data; }; });
    const kit = (name) => page.locator('.kit').getByRole('button', { name });
    await kit('Share').click();
    await text('Where do you get off?');
    await page.waitForTimeout(400);
    await shot(`${label}-share`);
    await page.locator('.form .row', { hasText: 'Berlin Hbf' }).click();
    const link = await page.evaluate(() => window.sharedLink);
    assert.match(link.text, /I'm on ICE 641, arriving at Berlin Hbf at \d\d:\d\d \(26 min late\)/);
    assert.match(link.url, /to=Berlin\+Hbf/);
    await kit('Log').click();
    await page.getByLabel('Got on at').selectOption('Hannover Hbf');
    await shot(`${label}-log-form`);
    await page.getByRole('button', { name: 'Add trip' }).click();
    await kit('Guess').click();
    await page.getByRole('button', { name: '5 more' }).click();
    await shot(`${label}-guess`);
    await page.getByRole('button', { name: 'Lock in guess' }).click();
    await text('Your guess: 10 min late');
    await kit('Connect').click();
    await text('Where do you change?');
    await page.locator('#sheet .row', { hasText: 'Berlin Hbf' }).click();
    await text('Which train next?');
    assert.ok(seen.some((u) => u.includes('stoptimes') && u.includes('time=')), 'asks for trains after arrival');
    await page.locator('#sheet .row', { hasText: 'RE 1' }).click();
    await text('Tight');
    await text('4 min to change');
    await shot(`${label}-connect`);
    await page.locator('[data-tab=log]').click();
    await text('km travelled');
    await text('Hannover Hbf to Berlin Hbf');
    await shot(`${label}-logbook`);
    const already = seen.length;
    await page.locator('[data-tab=trouble]').click();
    await text('By region');
    await text('Bavaria');
    await text('Changed platforms');
    assert.match(await page.locator('.flag').textContent(), /^\d+$/, 'the tab shows how many');
    assert.equal(seen.slice(already).filter((u) => u.includes('stoptimes') && !u.includes('SUBURBAN')).length, 8, 'each big station is asked once');
    await page.waitForTimeout(700);
    await page.getByRole('button', { name: 'Show all of Germany' }).click();
    await page.waitForTimeout(1500);
    await shot(`${label}-trouble`);
    await page.locator('[data-tab=connect]').click();
    await text('ICE 641 to RE 1');
    await page.goto(link.url);
    await page.reload();
    await text('Arrives at Berlin Hbf');
    await page.waitForTimeout(1500);
    await shot(`${label}-arrival`);
    await page.getByRole('button', { name: 'Close' }).click();
    await page.getByRole('button', { name: 'Trains near me' }).click();
    await text('Near you');
    await text('RE 1');
    await page.waitForTimeout(1200);
    await shot(`${label}-near`);
    await page.locator('[data-tab=home]').click();
    await page.getByRole('button', { name: 'About', exact: true }).click();
    await text('an independent, non-commercial project');
    await text('Created by Pranay Ninawe');
    await shot(`${label}-about`);
    await page.getByRole('button', { name: 'Close' }).click();
    await page.getByRole('button', { name: 'Show all of Germany' }).click();
    await text(/^In Germany now/);
    await page.waitForTimeout(1500);

    // Every map type loads its own layer and keeps the trains.
    for (const [name, host] of [['Satellite', 'tiles.maps.eox.at'], ['Railway', 'tiles.openrailwaymap.org'], ['Terrain', 'tiles.mapterhorn.com'], ['Streets', '/styles/liberty'], ['Simple', '']]) {
      const before = asked.length;
      await page.getByRole('button', { name: 'Map type' }).click();
      if (name === 'Satellite') await shot(`${label}-maps`);
      await page.getByRole('radio', { name }).click();
      await page.waitForTimeout(900);
      if (host) assert.ok(asked.slice(before).some((u) => u.includes(host)), `${name} asks for its tiles`);
      await shot(`${label}-map-${name.toLowerCase()}`);
      assert.ok(await page.locator('#maps').isHidden());
    }

    // 3D raises the ground on any map type, survives a change of type, and switches off again.
    const depth = page.getByRole('button', { name: '3D map' });
    const grounds = asked.filter((u) => u.includes('mapterhorn')).length;
    await depth.click();
    assert.equal(await depth.getAttribute('aria-pressed'), 'true');
    await page.waitForTimeout(2500);
    assert.ok(asked.filter((u) => u.includes('mapterhorn')).length >= grounds, 'asks for heights');
    await page.getByRole('button', { name: 'Map type' }).click();
    await page.getByRole('radio', { name: 'Terrain' }).click();
    await page.waitForTimeout(2500);
    await shot(`${label}-3d-far`);
    await page.locator('#sheet .row', { hasText: 'ICE 641' }).first().click();
    await text(/Next stop Potsdam Hbf/);
    await page.waitForTimeout(3000);
    await shot(`${label}-3d-near`);
    if (size.width < 500) { // A big window is too slow to ride through without a graphics card.
      await page.getByRole('button', { name: 'Ride along' }).click();
      await page.waitForTimeout(4500);
      // Hold the clock still, so a slow test machine can catch up with the moving train.
      await page.evaluate(() => { window.realNow = Date.now; const still = Date.now(); Date.now = () => still; });
      await page.waitForTimeout(3000);
      await shot(`${label}-3d-ride`);
      await page.evaluate(() => { Date.now = window.realNow; });
      await page.getByRole('button', { name: 'Leave ride' }).click();
      await page.waitForTimeout(1200);
    }
    await depth.click();
    await page.getByRole('button', { name: 'Map type' }).click();
    await page.getByRole('radio', { name: 'Simple' }).click();
    await page.getByRole('button', { name: 'Close' }).click();
    await page.getByRole('button', { name: 'Show all of Germany' }).click();
    await page.waitForTimeout(1500);

    await text('Saved');
    assert.ok(await page.locator('#sheet .row', { hasText: 'ICE 641' }).count() >= 2, 'the saved train is listed');
    const late = page.locator('.legend button', { hasText: '20 min or more' });
    await late.click();
    assert.equal(await late.getAttribute('aria-pressed'), 'false');
    assert.equal(await page.locator('#sheet .row .badge.verylate').count(), 1, 'only the saved copy is left');
    await late.click();
    await shot(`${label}-saved`);

    if (size.width < 500) {
      const sheet = page.locator('#sheet');
      const before = (await sheet.boundingBox()).height;
      const pull = async (to) => { const b = await sheet.boundingBox(); await page.mouse.move(120, b.y + 14); await page.mouse.down(); await page.mouse.move(120, b.y - 40, { steps: 3 }); await page.mouse.move(120, to, { steps: 5 }); await page.mouse.up(); await page.waitForTimeout(500); };
      await pull(100);
      assert.ok((await sheet.boundingBox()).height > before * 1.4, 'the panel pulls up');
      await pull(430);
      assert.ok(Math.abs((await sheet.boundingBox()).height - before) < 5, 'and back down');
    }

    // Tap the middle of the map until a train or station opens.
    const wide = size.width > 500;
    let opened = false;
    for (let y = 180; y < (wide ? 700 : 420) && !opened; y += 22)
      for (let x = wide ? 600 : 60; x < (wide ? 1000 : 320) && !opened; x += 30) {
        await page.mouse.click(x, y);
        if (await page.locator('#pick').isVisible()) { assert.ok(await page.locator('#pick .row').count() > 1); await page.locator('#pick .row').first().click(); }
        opened = /#(train|station)=/.test(page.url());
      }
    assert.ok(opened, 'tapping the map opens a train');

    const spill = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    assert.equal(spill, 0, 'no sideways scrolling');
    assert.deepEqual(errors, []);
    await page.context().close();
    console.log(`ok ${label}`);
  }

  // German phone, first visit: tips, your station, and no English left behind.
  {
    const { page, errors, shot } = await start({ width: 390, height: 844 }, '', { locale: 'de-DE', guide: true });
    const text = (t) => page.locator('#sheet').getByText(t).first().waitFor({ timeout: 8000 });
    await text(/^Gerade in Deutschland\. \d+ % pünktlich/);
    assert.equal(await page.evaluate(() => document.documentElement.lang), 'de');
    await page.locator('#guide').getByText('Tippe auf einen Zug').waitFor();
    await page.waitForTimeout(1200);
    await shot('de-guide');
    await page.locator('#guide').getByRole('button', { name: 'Weiter' }).click();
    await shot('de-guide-3d');
    await page.getByRole('button', { name: '3D-Karte' }).click();
    await page.locator('#guide').getByText('Mitfahren', { exact: true }).waitFor();
    await page.locator('#guide').getByRole('button', { name: 'Fertig' }).click();
    assert.ok(await page.locator('#guide').isHidden());
    await page.getByRole('button', { name: '3D-Karte' }).click();
    await page.getByRole('button', { name: /Deinen Bahnhof wählen/ }).click();
    assert.equal(await page.getByPlaceholder('Name deines Bahnhofs').count(), 1);
    await page.fill('#query', 'Berlin Hbf');
    await page.locator('#results .row', { hasText: 'Berlin Hbf' }).click();
    await text('Alle Abfahrten');
    await text('Dresden Hbf');
    await text('+26 Min.');
    await page.waitForTimeout(2500);
    await shot('de-home');
    const words = [];
    const read = async () => words.push(await page.evaluate(() => document.body.innerText + [...document.querySelectorAll('[aria-label]')].map((n) => n.ariaLabel).join(' ')));
    await read();
    for (const tab of ['near', 'connect', 'log', 'trouble']) { await page.locator(`[data-tab=${tab}]`).click(); await page.waitForTimeout(900); await read(); }
    await shot('de-trouble');
    await page.fill('#query', 'ice641'); await page.press('#query', 'Enter');
    await text(/Nächster Halt Potsdam Hbf/); await page.waitForTimeout(500); await read(); await shot('de-train');
    for (const kit of ['Teilen', 'Eintragen', 'Tippen']) { await page.locator('.kit').getByRole('button', { name: kit }).click(); await read(); }
    await page.getByRole('button', { name: 'Schließen' }).click();
    await page.getByRole('button', { name: 'Über die App' }).click(); await read(); await shot('de-about'); await page.locator('#sheet').evaluate((n) => [n, ...n.querySelectorAll('*')].find((x) => x.scrollHeight > x.clientHeight + 200 && getComputedStyle(x).overflowY !== 'visible')?.scrollBy(0, 700)); await page.waitForTimeout(300); await shot('de-about-2');
    const left = words.join(' ').replaceAll('Repairs on the line <b>near Hannover</b>', '').match(/\b(the|train|trains|station|stop|late|from|min to|with|your|loading|show|cancelled|delay|platform)\b/gi) ?? [];
    assert.deepEqual(left, [], 'no English left');
    await page.getByRole('button', { name: 'Switch to English' }).click();
    await page.locator('#sheet').getByText('About').first().waitFor();
    await page.goto('http://localhost:4179/'); await text('All departures');
    assert.ok(await page.locator('#guide').isHidden(), 'tips show once');
    // The station page unpins it.
    await page.getByRole('button', { name: 'All departures' }).click();
    await page.getByRole('button', { name: 'My station' }).click();
    await page.getByRole('button', { name: 'Make this my station' }).waitFor();
    assert.deepEqual(errors, []);
    await page.context().close();
    console.log('ok german, tips and your station');
  }

  // No signal: the app opens with the last trains, the pinned station and a train seen before.
  {
    const { page, errors, shot } = await start({ width: 390, height: 844 }, '', { offline: true });
    const text = (t) => page.locator('#sheet').getByText(t).first().waitFor({ timeout: 12000 });
    await text(/^In Germany now/);
    await page.evaluate(() => { localStorage.setItem('station', JSON.stringify({ id: 'de-DELFI_Berlin Hbf', name: 'Berlin Hbf' })); });
    await page.reload(); await text('All departures'); await text('Dresden Hbf');
    await page.fill('#query', 'ice641'); await page.press('#query', 'Enter'); await text(/Next stop Potsdam Hbf/);
    await page.evaluate(() => navigator.serviceWorker.ready);
    await page.waitForTimeout(1000);
    await page.context().setOffline(true);
    await page.unroute(/^https:/);
    await page.goto('http://localhost:4179/');
    await page.getByText(/^Offline\. Trains from \d\d:\d\d\.$/).waitFor({ timeout: 15000 });
    await text('Dresden Hbf'); await text(/^Saved at/); await text(/^In Germany now/);
    await page.waitForTimeout(1500);
    await shot('offline-home');
    await page.fill('#query', 'ice641'); await page.press('#query', 'Enter');
    await text(/Next stop Potsdam Hbf/); await text(/^No connection\. Saved at/);
    await shot('offline-train');
    assert.deepEqual(errors, []);
    await page.context().close();
    console.log('ok no signal');
  }

  // Two coupled trains share one spot, so a tap asks which one is meant.
  {
    twins = true;
    const { page, errors, shot } = await start({ width: 390, height: 844 });
    await page.locator('#sheet').getByText(/^In Germany now/).waitFor();
    await page.waitForTimeout(1500);
    const pick = page.locator('#pick');
    for (let y = 235; y < 285 && !(await pick.isVisible()); y += 8) for (let x = 245; x < 290 && !(await pick.isVisible()); x += 8) {
      await page.mouse.click(x, y);
      await page.waitForTimeout(60);
      if (/#(train|station)=/.test(page.url())) { await page.goBack(); await page.waitForTimeout(300); }
    }
    await pick.getByText('Which train?').waitFor({ timeout: 2000 });
    await shot('pick');
    assert.ok(await pick.locator('.row').count() > 1);
    const wanted = await pick.locator('.row b').last().textContent();
    await pick.locator('.row').last().click();
    assert.equal(new URLSearchParams(page.url().split('#')[1]).get('name'), wanted);
    assert.ok(await pick.isHidden());
    assert.deepEqual(errors, []);
    await page.context().close();
    twins = false;
    console.log('ok which train');
  }

  // A train sent along the S-Bahn moves over to the main line once the map shows its tracks.
  {
    tracks = true;
    trackStart = Date.now();
    const { page, errors, shot } = await start({ width: 390, height: 844 }, '#train=t_de-DELFI_1271&name=ICE+1271');
    await page.locator('#sheet').getByText(/^Next stop/).waitFor();
    await page.waitForTimeout(1500);
    await page.getByRole('button', { name: 'Ride along' }).click();
    await page.waitForFunction(() => document.documentElement.dataset.fixes === '1', null, { timeout: 15000 });
    await page.getByRole('button', { name: 'Leave ride' }).click();
    await page.waitForTimeout(3500);
    await shot('rails');
    await page.getByRole('button', { name: '3D map' }).click();
    await page.getByRole('button', { name: 'Ride along' }).click();
    await page.waitForTimeout(5000);
    await page.evaluate(() => { const still = Date.now(); Date.now = () => still; });
    await page.waitForTimeout(3000);
    await shot('rails-3d');
    await page.getByRole('button', { name: 'Leave ride' }).click();
    for (const name of ['RE70', 'S3']) {
      await page.fill('#query', name); await page.press('#query', 'Enter');
      await page.getByRole('button', { name: 'Ride along' }).click();
      await page.waitForTimeout(5000);
      await shot(`kind-${name}`);
      await page.getByRole('button', { name: 'Leave ride' }).click();
    }
    assert.equal(await page.evaluate(() => document.documentElement.dataset.fixes), '1', 'once is enough');
    assert.deepEqual(errors, []);
    await page.context().close();
    tracks = false;
    console.log('ok rails');
  }

  // Light drawing comes on by itself when frames are slow, as they are without a graphics card.
  {
    const { page, errors, shot } = await start({ width: 390, height: 844 }, '', { power: true });
    await page.locator('#sheet').getByText(/^In Germany now/).waitFor();
    await page.getByRole('button', { name: 'About', exact: true }).click();
    await page.getByRole('button', { name: 'Light', exact: true }).click();
    assert.equal(await page.evaluate(() => localStorage.getItem('power')), 'light');
    await page.waitForTimeout(800);
    await shot('light');
    await page.getByRole('button', { name: 'Automatic' }).click();
    assert.deepEqual(errors, []);
    await page.context().close();
    console.log('ok light drawing');
  }

  const shared = await start({ width: 390, height: 844 }, '#train=elsewhere&name=ICE+641');
  await shared.page.getByText(/Next stop Potsdam Hbf/).waitFor();
  await shared.page.context().close();
  console.log('ok shared link');

  for (const size of [{ width: 390, height: 844 }, { width: 1280, height: 800 }]) {
    const real = await start(size, '#style');
    await real.page.locator('#sheet').getByText(/^In Germany now/).waitFor();
    await real.page.waitForTimeout(1500);
    for (const name of ['Satellite', 'Railway', 'Terrain', 'Streets']) {
      await real.page.getByRole('button', { name: 'Map type' }).click();
      await real.page.getByRole('radio', { name }).click();
      await real.page.waitForTimeout(700);
    }
    assert.deepEqual(real.errors, []);
    await real.page.context().close();
  }
  console.log('ok map style');

  down = true;
  const broken = await start({ width: 390, height: 844 });
  await broken.page.getByText('The live service is not answering. Trying again soon.').waitFor();
  assert.deepEqual(broken.errors, []);
  await broken.page.context().close();
  console.log('ok service down');

  assert.ok(seen.filter((u) => u.includes('map/trips')).every((u) => +new URLSearchParams(u.split('?')[1]).get('zoom') <= 8), 'never asks for buses');
  console.log(`requests: ${seen.length}`);
} catch (error) {
  failed = true;
  console.error(error);
}
await browser.close();
await server.close();
process.exit(failed ? 1 : 0);
