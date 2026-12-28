import assert from 'node:assert/strict';
import { test } from 'node:test';
import { coaches, slope } from '../src/coaches.ts';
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
test('lies on one slope that crosses a river like a bridge', () => {
  const near = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-9, `${a} is not ${b}`);
  const hill = slope([10, 11, 12, 13, 14]);
  near(hill.tail, 10); near(hill.head, 14);
  const river = slope([20, 20, 12, 20, 20]);
  near(river.tail, 20); near(river.head, 20);
  const bank = [20, 20, 20, 12, 12], { tail, head } = slope(bank);
  bank.forEach((h, i) => assert.ok(tail + ((head - tail) * i) / 4 >= h - 1e-9));
});
test('knows how far along the train every corner is', () => {
  for (const { ring, share } of coaches(line, 0.018, true, true)) {
    assert.equal(share.length, ring.length);
    ring.forEach((p, i) => assert.ok(Math.abs((p[0] - 13) / 0.005 - share[i]) < 0.01));
  }
});
