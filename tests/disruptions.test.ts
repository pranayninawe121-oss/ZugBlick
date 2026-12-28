import assert from 'node:assert/strict';
import { test } from 'node:test';
import { HUBS, once, pickHub, platformChange, report } from '../src/disruptions.ts';
import type { StopTime } from '../src/model.ts';

const row = (id: string, name: string, delay: number, over: Partial<StopTime> = {}, place = {}): StopTime => ({
  place: { name: 'X', lat: 0, lon: 0, scheduledDeparture: '2026-12-28T10:00:00Z', departure: new Date(Date.parse('2026-12-28T10:00:00Z') + delay * 60000).toISOString(), departureTimestampReason: 'PREDICTED', ...place },
  mode: 'HIGHSPEED_RAIL', realTime: true, headsign: 'Y', agencyName: 'DB', tripId: id, tripShortName: id, displayName: name, cancelled: false, tripCancelled: false, ...over,
});

test('tells real platform changes from feed codes', () => {
  const at = (scheduledTrack: string, track: string) => platformChange({ name: '', lat: 0, lon: 0, scheduledTrack, track });
  assert.deepEqual(at('10', '9'), { from: '10', to: '9' });
  assert.deepEqual(at('12', '2'), { from: '12', to: '2' });
  assert.equal(at('92', '2'), null);
  assert.equal(at('Gleis 7', '7'), null);
});
test('rates a station', () => {
  const calm = Array.from({ length: 9 }, (_, i) => row(`${i}`, `ICE ${i}`, 0));
  assert.equal(report(HUBS[0], 'x', calm).level, 'fine');
  assert.equal(report(HUBS[0], 'x', [...calm, row('a', 'ICE 90', 25)]).level, 'some');
  const bad = report(HUBS[0], 'x', [...calm.slice(0, 6), row('a', 'ICE 90', 25), row('b', 'ICE 91', 0, { tripCancelled: true }), row('c', 'ICE 92', 0, {}, { track: '3', scheduledTrack: '4' })]);
  assert.equal(bad.level, 'some');
  assert.deepEqual([bad.cancelled.length, bad.late.length, bad.moved.length], [1, 1, 1]);
  assert.equal(report(HUBS[0], 'x', [row('a', 'ICE 90', 25), row('b', 'ICE 91', 0)]).level, 'heavy');
  assert.equal(report(HUBS[0], 'x', []).level, 'fine');
});
test('lists a cancelled train once', () => {
  const rows = [row('1', 'ICE 5', 0), row('2', 'ICE 5', 0), row('3', 'RE1', 0), row('4', 'RE1', 0)].map((r) => ({ row: r, hub: HUBS[0] }));
  assert.equal(once(rows).length, 3);
});
test('finds the main station, not a bus stop beside it', () => {
  const [lon, lat] = HUBS[7].at;
  const found = pickHub(HUBS[7], [{ id: 'bus', lat, lon, modes: ['BUS'] }, { id: 'far', lat: 50, lon, modes: ['HIGHSPEED_RAIL'] }, { id: 'main', lat: lat + 0.002, lon, modes: ['HIGHSPEED_RAIL', 'BUS'] }]);
  assert.equal(found?.id, 'main');
});
