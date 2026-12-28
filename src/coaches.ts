// Solid trains for the 3D map, built from stacked slices. No DOM and no network.
// Each carriage is its own shape, so the train bends with the line.
import { along, km, type LngLat } from './model.ts';

/** The band low on the side shows the delay. */
export type Paint = 'roof' | 'side' | 'band' | 'glass' | 'under';
/** `share` says how far along the train each corner is, from 0 at the tail to 1 at the front. */
export interface Slice { ring: LngLat[]; share: number[]; base: number; top: number; paint: Paint }

/** One layer of a carriage: from and to in heights, how wide, and how far its front sits back, in widths. */
interface Tier { paint: Paint; from: number; to: number; wide: number; back: number }

const FULL: Tier[] = [
  { paint: 'under', from: 0, to: 0.12, wide: 0.86, back: 0.12 },
  { paint: 'band', from: 0.12, to: 0.26, wide: 1, back: 0 },
  { paint: 'side', from: 0.26, to: 0.5, wide: 1, back: 0.1 },
  { paint: 'glass', from: 0.5, to: 0.64, wide: 0.99, back: 0.42 },
  { paint: 'glass', from: 0.64, to: 0.77, wide: 0.96, back: 0.85 },
  { paint: 'side', from: 0.77, to: 0.86, wide: 0.93, back: 1.3 },
  { paint: 'roof', from: 0.86, to: 1, wide: 0.82, back: 1.65 },
];
/** From far away only the main shapes can be seen. */
const PLAIN: Tier[] = [
  { paint: 'band', from: 0, to: 0.48, wide: 1, back: 0 },
  { paint: 'glass', from: 0.48, to: 0.72, wide: 0.97, back: 0.45 },
  { paint: 'roof', from: 0.72, to: 1, wide: 0.92, back: 0.8 },
];

/**
 * `line` runs from tail to front. `width` is in km. Heights come out in metres.
 * `sleek` gives the long nose of a high-speed train.
 */
export function coaches(line: LngLat[], width: number, sleek: boolean, detail: boolean): Slice[] {
  const dist = [0];
  for (let i = 1; i < line.length; i++) dist.push(dist[i - 1] + km(line[i - 1], line[i]));
  const total = dist[dist.length - 1];
  if (!(total > 0)) return [];
  const count = Math.max(1, Math.round(total / (width * (detail ? 5.5 : 9))));
  const each = total / count;
  const gap = count > 1 ? Math.min(width * 0.16, each * 0.1) : 0;
  const tall = width * 1000 * 1.05;
  const out: Slice[] = [];
  const at = (d: number) => along(line, dist, d / total).at;

  for (let n = 0; n < count; n++) {
    const a = at(n * each + (n ? gap / 2 : 0));
    const b = at((n + 1) * each - (n < count - 1 ? gap / 2 : 0));
    const length = km(a, b);
    if (!(length > 0)) continue;
    // Unit steps along and across this carriage, in degrees per km.
    const east = [(b[0] - a[0]) / length, (b[1] - a[1]) / length];
    const squash = Math.cos((a[1] * Math.PI) / 180);
    const side = [-east[1] / squash, east[0] * squash];
    const point = (x: number, y: number): LngLat => [a[0] + east[0] * x + side[0] * y, a[1] + east[1] * x + side[1] * y];
    const start = n * each + (n ? gap / 2 : 0);
    const shareAt = (x: number) => Math.min(1, Math.max(0, (start + x) / total));
    const front = n === count - 1;
    const rear = n === 0;

    for (const tier of detail ? FULL : PLAIN) {
      const half = (width / 2) * tier.wide;
      const nose = front ? Math.min(width * (sleek ? 1.9 : 0.75), length * 0.5) : 0;
      const setBack = front ? Math.min(tier.back * width * (sleek ? 1 : 0.4), length * 0.42) : 0;
      const tail = rear ? Math.min(width * 0.35, length * 0.2) : 0;
      const tailBack = rear ? Math.min(tier.back * width * 0.22, length * 0.15) : 0;
      const steps = detail ? 6 : 3;
      const end = length - setBack;
      /** Half the width at a distance from the back of the carriage. */
      const halfAt = (x: number) => {
        const t = tail && x < tailBack + tail ? 1 - (x - tailBack) / tail : 0;
        const f = nose && x > end - nose ? 1 - (end - x) / nose : 0;
        return half * Math.sqrt(Math.max(0, 1 - t ** 3)) * Math.sqrt(Math.max(0, 1 - f ** (sleek ? 1.9 : 3)));
      };
      const marks = [tailBack, end];
      for (let i = 1; i <= steps; i++) {
        if (tail) marks.push(tailBack + (tail * i) / steps);
        if (nose) marks.push(end - nose * (1 - (i - 1) / steps));
      }
      const xs = [...new Set(marks)].filter((x) => x >= tailBack && x <= end).sort((p, q) => p - q);
      const back = [...xs].reverse();
      const ring = [...xs.map((x) => point(x, -halfAt(x))), ...back.map((x) => point(x, halfAt(x)))];
      ring.push(ring[0]);
      out.push({ ring, share: [...xs, ...back, xs[0]].map(shareAt), base: tier.from * tall, top: tier.to * tall, paint: tier.paint });
    }
    // The bellows between two carriages.
    if (detail && !front) {
      const reach = gap + width * 0.1;
      const from = length - width * 0.05;
      const ring = [point(from, -width * 0.36), point(length + reach, -width * 0.36), point(length + reach, width * 0.36), point(from, width * 0.36)];
      ring.push(ring[0]);
      out.push({ ring, share: [from, length + reach, length + reach, from, from].map(shareAt), base: 0, top: tall * 0.8, paint: 'under' });
    }
  }
  return out;
}

/**
 * The height of the track over uneven ground, from heights at even steps along the line.
 * Dips of up to `span` steps are bridged, as over a river. Everywhere else the track lies on the ground.
 */
export function trackHeights(ground: number[], span: number): number[] {
  const reach = Math.max(1, Math.round(span / 2));
  const pass = (list: number[], pick: (...n: number[]) => number) => list.map((_, i) => pick(...list.slice(Math.max(0, i - reach), i + reach + 1)));
  // Filling dips: the highest point nearby, then the lowest of those. Slopes and hilltops keep their height.
  const filled = pass(pass(ground, Math.max), Math.min).map((h, i) => Math.max(h, ground[i]));
  return filled.map((h, i) => ((filled[i - 1] ?? h) + 2 * h + (filled[i + 1] ?? h)) / 4);
}
