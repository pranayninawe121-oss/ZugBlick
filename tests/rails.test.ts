import assert from 'node:assert/strict';
import { test } from 'node:test';
import { km, type LngLat } from '../src/model.ts';
import { applyFixes, findFixes as find, prepare, type Rails } from '../src/rails.ts';

const findFixes = (paths: LngLat[][], rails: Rails) => { const nets = prepare(rails); return nets ? find(paths, nets) : []; };

// Like Hamburg: the main line swings west between two places, and the S-Bahn runs further east.
const curve = (swing: number, from = 0, to = 1, shift = 0): LngLat[] => Array.from({ length: 21 }, (_, i) => {
  const t = from + ((to - from) * i) / 20;
  return [10 + shift + swing * Math.sin(Math.max(0, Math.min(1, (t - 0.2) / 0.6)) * Math.PI), 53.56 - t * 0.04];
});
const SHIFT = 0.0001; // The second track, about 7 m away.
const rails: Rails = {
  // Two tracks, cut into pieces that do not quite meet, as map tiles do.
  main: [curve(-0.006, 0, 0.49), curve(-0.006, 0.5, 1), curve(-0.006, 0, 0.3, SHIFT), curve(-0.006, 0.28, 1, SHIFT)],
  city: [curve(0.006, 0.15, 0.85)],
};
const wrong = curve(0.006);
const right = curve(-0.006);
const gap = (path: LngLat[], p: LngLat) => Math.min(...path.map((q) => km(p, q)));

test('leads a train from the S-Bahn back to the main line', () => {
  const fixes = findFixes([wrong], rails);
  assert.equal(fixes.length, 1);
  const fixed = applyFixes(wrong, fixes);
  assert.deepEqual([fixed[0], fixed[fixed.length - 1]], [wrong[0], wrong[wrong.length - 1]]);
  for (const p of right) assert.ok(gap(fixed, p) < 0.12, `${gap(fixed, p)} km off`);
  for (let i = 1; i < fixed.length; i++) assert.ok(fixed[i][1] <= fixed[i - 1][1] + 0.0002, 'never turns back');
});
test('works for the way back, and settles after one go', () => {
  const fixes = findFixes([wrong], rails);
  const fixed = applyFixes([...wrong].reverse(), fixes);
  assert.ok(gap(fixed, right[10]) < 0.12);
  assert.deepEqual(applyFixes(fixed, fixes), fixed);
  assert.equal(findFixes([fixed], rails).length, 0);
});
test('leaves right paths alone', () => {
  assert.equal(findFixes([right], rails).length, 0);
  assert.equal(applyFixes(right, findFixes([wrong], rails)), right);
});
test('does nothing without a way through, or away from city tracks', () => {
  assert.equal(findFixes([wrong], { ...rails, main: [curve(-0.006, 0, 0.3), curve(-0.006, 0.7, 1)] }).length, 0);
  assert.equal(findFixes([wrong], { ...rails, city: [] }).length, 0);
  assert.equal(findFixes([curve(0.012)], rails).length, 0);
});
test('does not turn off where tracks cross on a bridge', () => {
  const across: LngLat[] = [[9.98, 53.54], [10.02, 53.54]];
  assert.equal(findFixes([wrong], { main: [curve(-0.006, 0, 0.45), across], city: rails.city }).length, 0);
});
