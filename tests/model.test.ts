import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  bodyOf, frontOf, buildTrains, decodePolyline, delayMinutes, headingOf, inside, speedOf, km, mergeBoard, positionOf, progress, requestFor,
  stationName, statusOf, stopDelay, trainName, tripPosition, type Place, type Segment, type StopTime,
} from '../src/model.ts';
import outline from '../src/germany.json' with { type: 'json' };

// Names, times and the polyline prefix below come from Transitous on 27 December 2026.
const place = (name: string, lat: number, lon: number, extra: Partial<Place> = {}): Place => ({ name, lat, lon, stopId: name, ...extra });
const magdeburg = place('Magdeburg Hbf', 52.130512, 11.626963);
const potsdam = place('S Potsdam Hauptbahnhof', 52.39151, 13.066703);

const segment = (over: Partial<Segment> & { id?: string; name?: string } = {}): Segment => ({
  trips: [{ tripId: over.id ?? '20261227_14:48_de-DELFI_3529404677', displayName: over.name ?? 'ICE 641' }],
  mode: 'HIGHSPEED_RAIL', from: magdeburg, to: potsdam,
  departure: '2026-12-27T18:31:00Z', arrival: '2026-12-27T19:29:00Z',
  scheduledDeparture: '2026-12-27T18:01:00Z', scheduledArrival: '2026-12-27T19:03:00Z',
  realTime: true, polyline: '', ...over,
});
const at = (t: string) => Date.parse(`2026-12-27T${t}Z`);

test('decodes a real polyline to the departure station', () => {
  const [first, second] = decodePolyline('qdy^}abFYGEAGCMCEAEC', 4);
  assert.deepEqual(first, [11.6271, 52.1305]);
  assert.ok(Math.abs(second[1] - 52.1318) < 1e-9);
});

test('decodes negative steps', () => {
  assert.deepEqual(decodePolyline('_p~iF~ps|U_ulLnnqC_mqNvxq`@', 5), [[-120.2, 38.5], [-120.95, 40.7], [-126.453, 43.252]]);
});

test('reads delay from the next arrival', () => {
  const [train] = buildTrains([segment()], 4, at('19:00:00'));
  assert.equal(train.delay, 26);
  assert.equal(statusOf(train.delay), 'verylate');
  assert.equal(delayMinutes('2026-12-27T19:14:00Z', '2026-12-27T19:17:00Z'), -3);
  assert.equal(statusOf(5), 'ontime');
  assert.equal(statusOf(6), 'late');
});

test('no live data means unknown, not on time', () => {
  const [train] = buildTrains([segment({ realTime: false })], 4, at('19:00:00'));
  assert.equal(train.delay, null);
  assert.equal(statusOf(train.delay), 'unknown');
});

test('moves between stops and waits at the ends', () => {
  const [train] = buildTrains([segment()], 4, at('19:00:00'));
  assert.deepEqual(positionOf(train, at('18:00:00')).at, [magdeburg.lon, magdeburg.lat]);
  assert.deepEqual(positionOf(train, at('20:00:00')).at, [potsdam.lon, potsdam.lat]);
  const mid = positionOf(train, at('19:00:00'));
  assert.ok(Math.abs(mid.at[0] - 12.3468) < 0.01);
  assert.ok(mid.bearing > 60 && mid.bearing < 80);
});

test('draws a train of the right length behind its head', () => {
  const [train] = buildTrains([segment()], 4, at('19:00:00'));
  const line = bodyOf(train, at('19:00:00'), 10);
  assert.deepEqual(line.at(-1), positionOf(train, at('19:00:00')).at);
  assert.ok(Math.abs(km(line[0], line.at(-1)!) - 10) < 0.1);
  assert.ok(km(bodyOf(train, at('18:00:00'), 10)[0], [magdeburg.lon, magdeburg.lat]) < 0.01);
});

test('estimates speed and heading', () => {
  const [train] = buildTrains([segment()], 4, at('19:00:00'));
  assert.ok(Math.abs(speedOf(train, at('19:00:00'))! - 106) < 4);
  assert.equal(speedOf(train, at('20:00:00')), null);
  assert.ok(headingOf(train, at('19:00:00')) > 60 && headingOf(train, at('19:00:00')) < 80);
});

test('uses the next hop once the train has arrived', () => {
  const next = segment({ from: potsdam, to: place('Berlin', 52.525, 13.369), departure: '2026-12-27T19:31:00Z', arrival: '2026-12-27T19:52:00Z' });
  assert.equal(buildTrains([next, segment()], 4, at('19:30:00'))[0].from.name, potsdam.name);
  assert.equal(buildTrains([next, segment()], 4, at('19:10:00'))[0].from.name, magdeburg.name);
});

test('merges a train listed by two feeds and prefers live data', () => {
  const copy = segment({ id: '20261227_16:00_nl-OpenOV_399212448', realTime: false });
  const trains = buildTrains([copy, segment()], 4, at('19:00:00'));
  assert.equal(trains.length, 1);
  assert.ok(trains[0].id.includes('de-DELFI'));
});

test('keeps different trains on one regional line apart', () => {
  const re = { mode: 'REGIONAL_RAIL', name: 'RE1' };
  const later = segment({ ...re, id: 'b', scheduledDeparture: '2026-12-27T18:31:00Z' });
  const twin = segment({ ...re, id: 'c', name: 'RE1 (73745)', realTime: false });
  assert.equal(buildTrains([segment({ ...re, id: 'a' }), later, twin], 4, at('19:00:00')).length, 2);
});

test('drops planes and buses', () => {
  assert.equal(buildTrains([segment({ mode: 'AIRPLANE' }), segment({ mode: 'BUS' })], 4, 0).length, 0);
});

test('tidies station and train names', () => {
  assert.equal(stationName('S+U Berlin Hauptbahnhof'), 'Berlin Hbf');
  assert.equal(stationName('Braunschweig, Hauptbahnhof'), 'Braunschweig Hbf');
  assert.equal(stationName('Hamm (Westf), Hauptbahnhof'), 'Hamm (Westf) Hbf');
  assert.equal(stationName('S Südkreuz Bhf (Berlin)'), 'Berlin Südkreuz');
  assert.equal(stationName('S Ostbahnhof (Berlin)'), 'Berlin Ostbahnhof');
  assert.equal(stationName('Frankfurt (Oder), Bahnhof'), 'Frankfurt (Oder)');
  assert.equal(stationName('Minden, Bahnhof'), 'Minden');
  assert.equal(stationName('Stendal Hbf'), 'Stendal Hbf');
  assert.equal(stationName('Ulm Hauptbahnhof'), 'Ulm Hbf');
  assert.equal(trainName('RE1 (73745)'), 'RE 1');
  assert.equal(trainName('S1'), 'S1');
  assert.equal(trainName('ICE 641'), 'ICE 641');
});

test('merges board rows from two feeds', () => {
  const row = (tripId: string, displayName: string, realTime: boolean): StopTime => ({
    place: { ...magdeburg, departure: '2026-12-27T19:12:00Z', scheduledDeparture: '2026-12-27T19:12:00Z' },
    mode: 'REGIONAL_RAIL', realTime, headsign: 'Frankfurt (Oder)', agencyName: 'ODEG', tripId,
    tripShortName: '073745', displayName, cancelled: false, tripCancelled: false,
  });
  const rows = mergeBoard([row('x_de-DELFI_1', 'RE1 (73745)', false), row('x_de-VBB_2', 'RE1', true)], false);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].tripId, 'x_de-VBB_2');
  assert.equal(mergeBoard([row('a', 'RE1', true)], true).length, 0);
});

const stops: Place[] = [
  { ...magdeburg, departure: '2026-12-27T18:31:00Z', scheduledDeparture: '2026-12-27T18:01:00Z', departureTimestampReason: 'PREDICTED' },
  { ...place('skipped', 52.2, 12.2), arrival: '2026-12-27T18:50:00Z', departure: '2026-12-27T18:51:00Z', cancelled: true },
  { ...potsdam, arrival: '2026-12-27T19:29:00Z', departure: '2026-12-27T19:31:00Z' },
  { ...place('Berlin', 52.525, 13.369), arrival: '2026-12-27T19:52:00Z', arrivalTimestampReason: 'NO_RT_DATA' },
];

test('tracks progress and ignores cancelled stops', () => {
  assert.deepEqual(progress(stops, at('18:00:00')), { next: 0, state: 'before' });
  assert.deepEqual(progress(stops, at('18:40:00')), { next: 2, state: 'moving' });
  assert.deepEqual(progress(stops, at('19:30:00')), { next: 2, state: 'standing' });
  assert.deepEqual(progress(stops, at('21:00:00')), { next: 3, state: 'finished' });
  assert.equal(stopDelay(stops[0], 'departure'), 30);
  assert.equal(stopDelay(stops[3], 'arrival'), null);
  const p = tripPosition(stops, [], at('19:00:00'))!;
  assert.ok(p[0] > 12.2 && p[0] < 12.5);
});

test('asks for no more than the view needs', () => {
  const view = { west: 13, south: 52, east: 14, north: 53 };
  assert.equal(requestFor(view, 5).zoom, 6);
  assert.equal(requestFor(view, 7.5).zoom, 7);
  assert.equal(requestFor(view, 16).zoom, 8);
});

test('loads enough around a close view that a fast train stays inside until the next update', () => {
  const { box } = requestFor({ west: 13.369, south: 52.524, east: 13.371, north: 52.526 }, 17);
  const reach = (300 / 3600) * 100; // 100 seconds at 300 km/h, in km.
  assert.ok(km([13.371, 52.525], [box.east, 52.525]) > reach);
  assert.ok(km([13.37, 52.526], [13.37, box.north]) > reach);
});

test('moves the front from the first second after leaving a station', () => {
  const [train] = buildTrains([segment()], 4, at('18:31:00'));
  const total = train.dist.at(-1)!;
  assert.ok(Math.abs(frontOf(train, train.dep - 60_000, 0.35) - 0.14) < 1e-9);
  let last = frontOf(train, train.dep, 0.35);
  for (let t = train.dep + 1000; t <= train.arr; t += 1000) {
    const front = frontOf(train, t, 0.35);
    assert.ok(front > last && front <= total + 1e-9);
    last = front;
  }
  assert.ok(Math.abs(last - total) < 1e-9);
});

test('knows what is in Germany', () => {
  const land = outline as number[][][];
  assert.ok(inside([13.37, 52.52], land));
  assert.ok(inside([11.56, 48.14], land));
  assert.ok(!inside([2.35, 48.85], land));
  assert.ok(!inside([16.37, 48.2], land));
});

test('drops a copy without live data that has another name', () => {
  const plan = { departure: '2026-12-27T18:01:00Z', arrival: '2026-12-27T19:03:00Z', realTime: false };
  assert.deepEqual(buildTrains([segment(), segment({ id: 'x', name: 'FLX 9', ...plan })], 4, at('18:40:00')).map((t) => t.name), ['ICE 641']);
  const later = { ...plan, scheduledDeparture: '2026-12-27T18:06:00Z', scheduledArrival: '2026-12-27T19:08:00Z' };
  assert.equal(buildTrains([segment(), segment({ id: 'x', name: 'FLX 9', ...later })], 4, at('18:40:00')).length, 2);
  assert.equal(buildTrains([segment(), segment({ id: 'x', name: 'ICE 1641' })], 4, at('18:40:00')).length, 2, 'coupled trains with live data both stay');
});
