// The train data sometimes sends an ICE along S-Bahn, U-Bahn or tram tracks that run between the same places.
// This finds such stretches and leads them back along the main line. No DOM and no network.
import { km, type LngLat } from './model.ts';

/** Tracks from the map: main lines, and those only city trains use. */
export interface Rails { main: LngLat[][]; city: LngLat[][] }
/** A stretch of main line that replaces a wrong one between its two ends. */
export type Fix = LngLat[];

const CELL = 0.0006; // About 65 m north to south, 40 m east to west.
const ON_MAIN = 0.035;
const ON_CITY = 0.025;

interface Node { at: LngLat; line: number; heading: number; next: number[] }

/** Points at most `step` km apart along a line. */
function dense(line: LngLat[], step: number): LngLat[] {
  const out: LngLat[] = [];
  for (let i = 0; i < line.length - 1; i++) {
    const [a, b] = [line[i], line[i + 1]];
    const parts = Math.max(1, Math.ceil(km(a, b) / step));
    for (let k = 0; k < parts; k++) out.push([a[0] + ((b[0] - a[0]) * k) / parts, a[1] + ((b[1] - a[1]) * k) / parts]);
  }
  if (line.length) out.push(line[line.length - 1]);
  return out;
}

/** Direction of a line, where back and forth are the same: 0 to 180. */
const heading = (a: LngLat, b: LngLat) =>
  ((Math.atan2((b[0] - a[0]) * Math.cos((a[1] * Math.PI) / 180), b[1] - a[1]) * 180) / Math.PI + 360) % 180;
const apart = (a: number, b: number) => { const d = Math.abs(a - b); return Math.min(d, 180 - d); };

class Net {
  nodes: Node[] = [];
  private cells = new Map<string, number[]>();
  constructor(lines: LngLat[][]) {
    lines.forEach((raw, line) => {
      const points = dense(raw, 0.02);
      if (points.length < 2) return;
      const start = this.nodes.length;
      points.forEach((at, i) => {
        const index = start + i;
        const next = [i > 0 ? index - 1 : -1, i < points.length - 1 ? index + 1 : -1].filter((n) => n >= 0);
        this.nodes.push({ at, line, heading: heading(points[Math.max(0, i - 1)], points[Math.min(points.length - 1, i + 1)]), next });
        const key = this.key(at, 0, 0);
        const cell = this.cells.get(key);
        if (cell) cell.push(index); else this.cells.set(key, [index]);
      });
    });
  }
  private key = (p: LngLat, x: number, y: number) => `${Math.floor(p[0] / CELL) + x},${Math.floor(p[1] / CELL) + y}`;
  around(p: LngLat, reach: number): { index: number; away: number }[] {
    const span = Math.ceil(reach / 0.038);
    const out: { index: number; away: number }[] = [];
    for (let x = -span; x <= span; x++) for (let y = -span; y <= span; y++)
      for (const index of this.cells.get(this.key(p, x, y)) ?? []) {
        const away = km(p, this.nodes[index].at);
        if (away <= reach) out.push({ index, away });
      }
    return out;
  }
  near = (p: LngLat, reach: number) => this.around(p, reach).sort((a, b) => a.away - b.away)[0];

  /** Shortest way along the tracks, or null when there is none within `limit` km. */
  route(from: number, to: number, limit: number): LngLat[] | null {
    const cost = new Map([[from, 0]]);
    const back = new Map<number, number>();
    const done = new Set<number>();
    const heap: [number, number][] = [[0, from]];
    const push = (item: [number, number]) => {
      let i = heap.push(item) - 1;
      while (i > 0 && heap[(i - 1) >> 1][0] > heap[i][0]) { const p = (i - 1) >> 1; [heap[p], heap[i]] = [heap[i], heap[p]]; i = p; }
    };
    const pop = () => {
      const top = heap[0];
      const last = heap.pop()!;
      if (heap.length) {
        heap[0] = last;
        for (let i = 0; ;) {
          let low = i;
          for (const c of [2 * i + 1, 2 * i + 2]) if (c < heap.length && heap[c][0] < heap[low][0]) low = c;
          if (low === i) break;
          [heap[low], heap[i]] = [heap[i], heap[low]];
          i = low;
        }
      }
      return top;
    };
    while (heap.length) {
      const [spent, here] = pop();
      if (done.has(here)) continue;
      done.add(here);
      if (here === to) {
        const out: LngLat[] = [];
        for (let n: number | undefined = to; n !== undefined; n = back.get(n)) out.push(this.nodes[n].at);
        return out.reverse();
      }
      if (spent > limit) return null;
      const node = this.nodes[here];
      const go = (next: number, price: number) => {
        if (spent + price < (cost.get(next) ?? Infinity)) { cost.set(next, spent + price); back.set(next, here); push([spent + price, next]); }
      };
      for (const next of node.next) go(next, km(node.at, this.nodes[next].at));
      // Map tiles cut tracks into pieces, and points are not marked, so tracks side by side count as joined.
      // Tracks that cross on a bridge do not, because they point in different directions.
      for (const { index, away } of this.around(node.at, 0.024))
        if (this.nodes[index].line !== node.line && apart(this.nodes[index].heading, node.heading) < 25) go(index, away + 0.01);
    }
    return null;
  }
}

/** Where a point falls on a line: before which corner, and how far off. */
function place(path: LngLat[], p: LngLat): { index: number; away: number } {
  let best = { index: 0, away: Infinity };
  const squash = Math.cos((p[1] * Math.PI) / 180);
  for (let i = 0; i < path.length - 1; i++) {
    const [ax, ay, bx, by] = [(path[i][0] - p[0]) * squash, path[i][1] - p[1], (path[i + 1][0] - p[0]) * squash, path[i + 1][1] - p[1]];
    const [dx, dy] = [bx - ax, by - ay];
    const t = Math.min(1, Math.max(0, -(ax * dx + ay * dy) / (dx * dx + dy * dy || 1)));
    const away = Math.hypot(ax + dx * t, ay + dy * t) * 111.2;
    if (away < best.away) best = { index: i + 1, away };
  }
  return best;
}

/** Puts known corrections into a path. Returns the same path when none applies. */
export function applyFixes(path: LngLat[], fixes: Fix[]): LngLat[] {
  let out = path;
  for (const fix of fixes) {
    const a = place(out, fix[0]);
    const b = place(out, fix[fix.length - 1]);
    if (a.away > 0.06 || b.away > 0.06 || a.index === b.index) continue;
    const [from, to, line] = a.index < b.index ? [a.index, b.index, fix] : [b.index, a.index, [...fix].reverse()];
    // Only where the path really leaves this stretch, so trains with a right path stay as they are.
    if (!dense([line[0], ...out.slice(from, to), line[line.length - 1]], 0.05).some((p) => place(line, p).away > 0.05)) continue;
    out = [...out.slice(0, from), ...line, ...out.slice(to)];
  }
  return out;
}

export interface Nets { main: Net; city: Net; box: number[] }
/** Gets the tracks ready for looking things up. This is the slow part, so it is done once for each area. */
export function prepare(rails: Rails): Nets | null {
  if (!rails.main.length || !rails.city.length) return null;
  const all = [...rails.main, ...rails.city].flat();
  const box = all.reduce(([w, s, e, n], [x, y]) => [Math.min(w, x), Math.min(s, y), Math.max(e, x), Math.max(n, y)], [180, 90, -180, -90]);
  return { main: new Net(rails.main), city: new Net(rails.city), box };
}

/** Builds the corrections that these paths need, from the tracks around them, beyond the `known` ones. */
export function findFixes(paths: LngLat[][], { main, city, box: [west, south, east, north] }: Nets, known: Fix[] = []): Fix[] {
  const fixes: Fix[] = [];
  for (const raw of paths) {
    const points = dense(applyFixes(raw, [...known, ...fixes]), 0.03);
    let start = -1; // The last point on the main line.
    let off = 0;
    let onCity = 0;
    points.forEach((p, i) => {
      if (p[0] < west || p[0] > east || p[1] < south || p[1] > north) {
        start = -1; // The map has not loaded this far, so nothing can be said here.
        off = onCity = 0;
        return;
      }
      if (!main.near(p, ON_MAIN)) {
        off++;
        if (city.near(p, ON_CITY)) onCity++;
        return;
      }
      if (start >= 0 && off > 5 && onCity / off > 0.6) {
        const [a, b] = [main.near(points[start], ON_MAIN), main.near(p, ON_MAIN)];
        const length = points.slice(start, i).reduce((sum, q, k) => sum + km(q, points[start + k + 1]), 0);
        const line = main.route(a.index, b.index, length * 1.5 + 0.3);
        if (line && line.length > 2) fixes.push(line);
      }
      start = i;
      off = onCity = 0;
    });
  }
  return fixes;
}
