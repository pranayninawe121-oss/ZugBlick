import assert from 'node:assert/strict';
import { test } from 'node:test';
import { approach, connection, describeView, findStop, isDay, passing, points, record, remember, totals, tripKm } from '../src/extras.ts';
import { stationName, type LngLat, type Place, type Train } from '../src/model.ts';

const stop = (name: string, lon: number, lat = 52): Place => ({ name, stopId: name, lon, lat });
const path: LngLat[] = [[13, 52], [13.5, 52]];
const train = { id: 't', name: 'RE 1', kind: 'regional', live: true, delay: 0, from: stop('A', 13), to: stop('B', 13.5), dep: 0, arr: 600_000, path, dist: [0, 34.23] } as Train;

test('judges connections', () => {
  const at = (m: number) => connection(0, m * 60_000).verdict;
  assert.deepEqual([-3, 0, 1, 5, 6].map(at), ['missed', 'missed', 'tight', 'tight', 'safe']);
  assert.equal(connection(0, 600_000, true).verdict, 'cancelled');
  assert.equal(connection(0, -180_000).minutes, -3);
});

test('finds a stop by id, name or place', () => {
  const stops = [stop('Hamm Hauptbahnhof', 7.8), stop('S Potsdam Hauptbahnhof', 13.06)];
  assert.equal(findStop(stops, { id: 'Hamm Hauptbahnhof' }, stationName), 0);
  assert.equal(findStop(stops, { name: 'Potsdam Hbf' }, stationName), 1);
  assert.equal(findStop(stops, { id: 'x', lon: 13.061, lat: 52 }, stationName), 1);
  assert.equal(findStop(stops, { name: 'Ulm' }, stationName), -1);
});

test('predicts when a train passes', () => {
  const pass = approach(train, [13.25, 52.002], 0);
  assert.ok(Math.abs(pass.at - 300_000) < 6000);
  assert.ok(pass.km < 0.3);
  assert.equal(passing([train], [13.25, 52.5], 0).length, 0);
  assert.equal(passing([train], [13.25, 52.002], 400_000).length, 0, 'already gone');
});

test('knows day from night', () => {
  const berlin: LngLat = [13.4, 52.5];
  const day = (t: string) => isDay(berlin, Date.parse(t));
  // Berlin, 28 December: sunrise about 08:17, sunset about 15:59 local time.
  assert.deepEqual(['2026-12-28T07:05Z', '2026-12-28T07:30Z', '2026-12-28T14:50Z', '2026-12-28T15:10Z'].map(day), [false, true, true, false]);
  assert.deepEqual(['2026-06-21T03:30Z', '2026-06-21T19:00Z', '2026-06-21T20:00Z'].map(day), [true, true, false]);
});

test('adds up the logbook', () => {
  assert.equal(tripKm([stop('A', 13), stop('B', 13.5)], path, 0, 1), 34);
  const e = { id: '1', name: 'RE 1', from: 'A', to: 'B', due: 0, km: 34, settled: true };
  assert.deepEqual(totals([{ ...e, delay: 7 }, { ...e, from: 'C', delay: -2 }]), { trips: 2, km: 68, stations: 3, lost: 7 });
});

test('scores guesses', () => assert.deepEqual([points(5, 5), points(5, 7), points(5, 0), points(5, 20)], [10, 6, 3, 0]));

test('remembers one delay a day', () => {
  let seen = remember({}, 'ICE 1', '2026-12-27', 3);
  assert.equal(record(seen, 'ICE 1'), undefined);
  seen = remember(remember(seen, 'ICE 1', '2026-12-28', 2), 'ICE 1', '2026-12-28', 12);
  assert.equal(record(seen, 'ICE 1'), 'On time on 1 of the 2 days you looked');
});

test('describes the view', () => {
  const sights = [{ name: 'Burg', at: [13.01, 52] as LngLat, kind: 'town' as const }, { name: 'Elbe', at: [13.005, 52] as LngLat, kind: 'water' as const }];
  assert.equal(describeView(sights, [13, 52]), 'Passing Burg, by the water: Elbe');
  assert.equal(describeView(sights, [14, 52]), '');
});
