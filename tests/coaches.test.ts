import assert from 'node:assert/strict';
import { test } from 'node:test';
import { coaches, trackHeights } from '../src/coaches.ts';
import { km, type LngLat } from '../src/model.ts';

const line: LngLat[] = [[13, 52], [13.005, 52]]; // Heading east, about 340 m.

test('builds closed slices that stack without gaps', () => {
  const all = coaches(line, 0.018, true, true);
  for (const s of all) {
    assert.deepEqual(s.ring[0], s.ring[s.ring.length - 1]);
    assert.ok(s.top > s.base && s.ring.every((p) => p.every(Number.isFinite)));
  }
  assert.equal(Math.max(...all.map((s) => s.top)).toFixed(1), (18 * 1.05).toFixed(1));
  assert.ok(new Set(all.map((s) => s.paint)).size === 4);
});
test('stays on its stretch of track and keeps its width', () => {
  const points = coaches(line, 0.018, true, true).flatMap((s) => s.ring);
  assert.ok(Math.min(...points.map((p) => p[0])) >= 13 - 1e-9 && Math.max(...points.map((p) => p[0])) <= 13.005 + 1e-9);
  const south = Math.min(...points.map((p) => p[1])), north = Math.max(...points.map((p) => p[1]));
  assert.ok(Math.abs(km([13, south], [13, north]) - 0.018) < 0.0005);
});
test('slopes back at the front only', () => {
  const all = coaches(line, 0.018, true, true);
  const reach = (top: boolean) => Math.max(...all.filter((s) => (top ? s.base > 15 : s.base < 3 && s.base > 0)).flatMap((s) => s.ring.map((p) => p[0])));
  assert.ok(reach(false) - reach(true) > 0.0002);
});
test('is simpler from far away, and copes with a standing point', () => {
  assert.ok(coaches(line, 0.018, true, false).length < coaches(line, 0.018, true, true).length / 2);
  assert.deepEqual(coaches([[13, 52], [13, 52]], 0.018, true, true), []);
});
test('lies on the ground, and crosses a river like a bridge', () => {
  const close = (a: number[], b: number[]) => a.slice(6, -6).forEach((h, k) => { const i = k + 6; assert.ok(Math.abs(h - b[i]) < 0.6, `${h} is not ${b[i]} at ${i}`); });
  const hill = Array.from({ length: 30 }, (_, i) => 10 + i * 0.4);
  close(trackHeights(hill, 6), hill);
  const top = Array.from({ length: 30 }, (_, i) => 20 - Math.abs(i - 15) * 0.3);
  close(trackHeights(top, 6), top);
  const river = Array.from({ length: 30 }, (_, i) => (i > 12 && i < 17 ? 8 : 20));
  close(trackHeights(river, 6), river.map(() => 20));
  // A bank ahead does not lift the train that is still in the plain.
  const bank = Array.from({ length: 40 }, (_, i) => (i > 25 ? 20 : 12));
  assert.equal(trackHeights(bank, 6)[10], 12);
});
test('knows how far along the train every corner is', () => {
  for (const { ring, share } of coaches(line, 0.018, true, true)) {
    assert.equal(share.length, ring.length);
    ring.forEach((p, i) => assert.ok(Math.abs((p[0] - 13) / 0.005 - share[i]) < 0.01));
  }
});
