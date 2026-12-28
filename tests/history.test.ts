import assert from 'node:assert/strict';
import { test } from 'node:test';
import { outdated, pastAt, stationKey, timetableChange, type History } from '../src/history.ts';

const history: History = { from: '2026-09-01', to: '2026-11-30', stations: ['Berlin Hauptbahnhof', 'Frankfurt (Main) Hbf'], trains: { 'ICE 641': [[0, 80, 45, 5, 7, 31]] } };

test('matches station spellings', () => {
  assert.equal(stationKey('Berlin Hbf (tief)'), stationKey('Berlin Hauptbahnhof'));
  assert.equal(stationKey('Berlin-Spandau'), stationKey('Berlin Spandau'));
  assert.equal(stationKey('Frankfurt (Main) Hauptbahnhof'), stationKey('Frankfurt (Main) Hbf'));
  assert.notEqual(stationKey('Frankfurt (Oder)'), stationKey('Frankfurt (Main) Hbf'));
});
test('works out the late share from days it ran', () => {
  assert.equal(pastAt(history, 'ICE 641', 'Berlin Hbf')?.share, 60);
  assert.equal(pastAt(history, 'ICE 641', 'Köln Hbf'), undefined);
  assert.equal(pastAt(history, 'ICE 1', 'Berlin Hbf'), undefined);
});
test('skips stops a train rarely served', () => {
  const rare = { ...history, trains: { 'ICE 1272': [[0, 5, 4, 0, 14, 24], [1, 59, 18, 2, 1, 13]] } };
  assert.equal(pastAt(rare, 'ICE 1272', 'Berlin Hbf'), undefined);
  assert.equal(pastAt(rare, 'ICE 1272', 'Frankfurt (Main) Hbf')?.days, 59);
});
test('knows when the timetable changed', () => {
  assert.deepEqual([2024, 2025, 2026, 2027].map(timetableChange), ['2024-12-15', '2025-12-14', '2026-12-13', '2027-12-12']);
  assert.deepEqual(['2026-12-12', '2026-12-28', '2027-02-01'].map((d) => outdated(history, d)), [false, true, true]);
  assert.equal(outdated({ ...history, to: '2026-12-31' }, '2027-02-01'), false);
});
