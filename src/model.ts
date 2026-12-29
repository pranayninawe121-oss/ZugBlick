// Pure logic: no DOM and no network, so it can be unit-tested in Node.

export type LngLat = [number, number];

export interface Place {
  name: string;
  stopId?: string;
  lat: number;
  lon: number;
  arrival?: string;
  departure?: string;
  scheduledArrival?: string;
  scheduledDeparture?: string;
  track?: string;
  scheduledTrack?: string;
  cancelled?: boolean;
  arrivalTimestampReason?: string;
  departureTimestampReason?: string;
}

/** One hop between two stops, as returned by /map/trips. */
export interface Segment {
  trips: { tripId: string; displayName?: string }[];
  mode: string;
  from: Place;
  to: Place;
  departure: string;
  arrival: string;
  scheduledDeparture: string;
  scheduledArrival: string;
  realTime: boolean;
  polyline: string;
}

export interface StopTime {
  place: Place;
  mode: string;
  realTime: boolean;
  headsign: string;
  tripFrom?: Place;
  tripTo?: Place;
  agencyName: string;
  tripId: string;
  tripShortName: string;
  displayName: string;
  cancelled: boolean;
  tripCancelled: boolean;
}

export interface Leg {
  mode: string;
  from: Place;
  to: Place;
  realTime: boolean;
  headsign?: string;
  agencyName?: string;
  displayName?: string;
  cancelled?: boolean;
  intermediateStops?: Place[];
  legGeometry?: { points: string; precision: number };
  alerts?: { headerText?: string; descriptionText?: string }[];
}

export type Kind = 'long' | 'regional' | 'suburban';
export type Status = 'ontime' | 'late' | 'verylate' | 'unknown';

export interface Train {
  id: string;
  name: string;
  kind: Kind;
  live: boolean;
  delay: number | null;
  from: Place;
  to: Place;
  dep: number;
  arr: number;
  /** Departure and arrival in the timetable. */
  planned: [number, number];
  path: LngLat[];
  dist: number[];
}

const KINDS: Record<string, Kind> = {
  HIGHSPEED_RAIL: 'long',
  LONG_DISTANCE: 'long',
  NIGHT_RAIL: 'long',
  REGIONAL_RAIL: 'regional',
  REGIONAL_FAST_RAIL: 'regional',
  SUBURBAN: 'suburban',
  METRO: 'suburban',
};

export const kindOf = (mode: string): Kind | null => KINDS[mode] ?? null;

/** Whole minutes behind plan. Negative means early. */
export function delayMinutes(actual?: string, planned?: string): number | null {
  if (!actual || !planned) return null;
  const minutes = Math.round((Date.parse(actual) - Date.parse(planned)) / 60000);
  return Number.isFinite(minutes) ? minutes : null;
}

/** Up to 5 minutes counts as on time, matching DB's own punctuality figure. */
export function statusOf(delay: number | null): Status {
  if (delay === null) return 'unknown';
  if (delay < 6) return 'ontime';
  return delay < 20 ? 'late' : 'verylate';
}

/** Feeds spell one station several ways: "S+U Berlin Hauptbahnhof", "Hamm (Westf), Hauptbahnhof". */
export function stationName(raw: string): string {
  return raw
    .replace(/^(S\+U|S|U)\s+(?=\S)/, '')
    .replace(/,?\s+Hauptbahnhof\b/, ' Hbf')
    .replace(/,\s*Bahnhof$/, '')
    .replace(/\s+(Bahnhof|Bhf|Bf)$/, '')
    .replace(/\s+Bhf(?=\s+\()/, '')
    .replace(/^(.+?)\s+\(Berlin\)$/, 'Berlin $1')
    .replace(/^Berlin Berlin/, 'Berlin')
    .trim();
}

/** "RE1 (73745)" -> "RE 1", "S1" -> "S1", "ICE 641" -> "ICE 641". */
export function trainName(raw: string): string {
  return raw
    .replace(/\s*\(\d+\)\s*$/, '')
    .replace(/^(RE|RB|IRE|RS|MEX)(\d)/, '$1 $2')
    .trim();
}

export function decodePolyline(text: string, precision: number): LngLat[] {
  const scale = 10 ** precision;
  const out: LngLat[] = [];
  let i = 0;
  let lat = 0;
  let lon = 0;
  const next = () => {
    let result = 0;
    let factor = 1;
    let byte: number;
    do {
      byte = text.charCodeAt(i++) - 63;
      result += (byte & 31) * factor;
      factor *= 32;
    } while (byte >= 32 && i < text.length);
    return result % 2 ? -(result + 1) / 2 : result / 2;
  };
  while (i < text.length) {
    lat += next();
    lon += next();
    out.push([lon / scale, lat / scale]);
  }
  return out;
}

export function km(a: LngLat, b: LngLat): number {
  const rad = Math.PI / 180;
  const x = (b[0] - a[0]) * rad * Math.cos(((a[1] + b[1]) / 2) * rad);
  const y = (b[1] - a[1]) * rad;
  return Math.hypot(x, y) * 6371;
}

export function cumulative(path: LngLat[]): number[] {
  const dist = [0];
  for (let i = 1; i < path.length; i++) dist.push(dist[i - 1] + km(path[i - 1], path[i]));
  return dist;
}

export interface Position {
  at: LngLat;
  bearing: number;
}

export function along(path: LngLat[], dist: number[], share: number): Position {
  const last = path.length - 1;
  const goal = dist[last] * Math.min(1, Math.max(0, share));
  let lo = 0;
  let hi = last;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (dist[mid] <= goal) lo = mid;
    else hi = mid;
  }
  const a = path[lo];
  const b = path[hi];
  const span = dist[hi] - dist[lo];
  const t = span > 0 ? (goal - dist[lo]) / span : 0;
  const east = (b[0] - a[0]) * Math.cos((a[1] * Math.PI) / 180);
  return {
    at: [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t],
    bearing: (Math.atan2(east, b[1] - a[1]) * 180) / Math.PI,
  };
}

/** Where the train should be at `now`, assuming even speed between two stops. */
export const positionOf = (train: Train, now: number): Position =>
  along(train.path, train.dist, (now - train.dep) / Math.max(1, train.arr - train.dep));

/** Average speed over the current hop in km/h, or null while the train stands. */
export function speedOf(train: Train, now: number): number | null {
  if (now < train.dep || now > train.arr) return null;
  const hours = (train.arr - train.dep) / 3_600_000;
  return hours > 0 ? Math.round(train.dist[train.dist.length - 1] / hours) : null;
}

/** Heading over a longer stretch, so a camera behind the train does not twitch. */
export function headingOf(train: Train, now: number): number {
  const total = train.dist[train.dist.length - 1] || 1;
  const share = Math.min(1, Math.max(0, (now - train.dep) / Math.max(1, train.arr - train.dep)));
  const back = along(train.path, train.dist, Math.max(0, share - 0.25 / total)).at;
  const front = along(train.path, train.dist, Math.min(1, share + 0.5 / total)).at;
  const east = (front[0] - back[0]) * Math.cos((back[1] * Math.PI) / 180);
  return (Math.atan2(east, front[1] - back[1]) * 180) / Math.PI;
}

/**
 * How far the front has come along this hop, in km. A train starts partly drawn, so its front begins ahead
 * of the station. The head start shrinks as it drives, so the front moves from the first second.
 */
export function frontOf({ dist, dep, arr }: Pick<Train, 'dist' | 'dep' | 'arr'>, now: number, length: number): number {
  const total = dist[dist.length - 1];
  const gone = Math.min(1, Math.max(0, (now - dep) / Math.max(1, arr - dep))) * total;
  const start = Math.min(total, length * 0.4);
  return start > 0 ? gone + start * Math.max(0, 1 - gone / Math.min(total, start * 3)) : gone;
}

/**
 * The stretch of track the train covers, tail first, so it can be drawn as a train that
 * bends with the line. `length` is in km. A train leaving a station slides out of it.
 */
export function bodyOf(train: Train, now: number, length: number): LngLat[] {
  const { path, dist } = train;
  const total = dist[dist.length - 1];
  const head = frontOf(train, now, length);
  const tail = Math.max(0, head - length);
  const at = (d: number) => along(path, dist, total ? d / total : 0).at;
  const middle = path.filter((_, i) => dist[i] > tail && dist[i] < head);
  return [at(tail), ...middle, at(head)];
}

/** Picks the hop a trip is on now. While it waits at a platform, that is the next hop. */
function currentHop(hops: Segment[], now: number): Segment {
  const sorted = [...hops].sort((a, b) => Date.parse(a.departure) - Date.parse(b.departure));
  return sorted.find((h) => Date.parse(h.arrival) > now) ?? sorted[sorted.length - 1];
}

function toTrain(hop: Segment, precision: number, kind: Kind): Train {
  let path = decodePolyline(hop.polyline, precision);
  if (path.length < 2)
    path = [
      [hop.from.lon, hop.from.lat],
      [hop.to.lon, hop.to.lat],
    ];
  return {
    id: hop.trips[0].tripId,
    name: trainName(hop.trips[0].displayName ?? 'Train'),
    kind,
    live: hop.realTime,
    delay: hop.realTime ? delayMinutes(hop.arrival, hop.scheduledArrival) : null,
    from: hop.from,
    to: hop.to,
    dep: Date.parse(hop.departure),
    arr: Date.parse(hop.arrival),
    planned: [Date.parse(hop.scheduledDeparture), Date.parse(hop.scheduledArrival)],
    path,
    dist: cumulative(path),
  };
}

const rank = (t: { id: string; live: boolean }) =>
  (t.live ? 2 : 0) + (t.id.includes('_de-DELFI_') ? 1 : 0);

/**
 * The same train can arrive from several national feeds. Long-distance numbers are
 * unique, so they match by name. Regional lines run many trains under one name, so
 * they also need the same planned hop.
 */
export function buildTrains(segments: Segment[], precision: number, now: number): Train[] {
  const trips = new Map<string, Segment[]>();
  for (const s of segments) {
    const id = s.trips[0]?.tripId;
    if (!id || !kindOf(s.mode)) continue;
    const list = trips.get(id);
    if (list) list.push(s);
    else trips.set(id, [s]);
  }
  const best = new Map<string, Train>();
  for (const hops of trips.values()) {
    const hop = currentHop(hops, now);
    const train = toTrain(hop, precision, kindOf(hop.mode)!);
    const numbered = train.kind === 'long' && /\d/.test(train.name);
    const key = numbered
      ? train.name
      : [
          train.name,
          hop.scheduledDeparture,
          hop.scheduledArrival,
          hop.from.lat.toFixed(1),
          hop.from.lon.toFixed(1),
        ].join('|');
    const other = best.get(key);
    if (!other || rank(train) > rank(other)) best.set(key, train);
  }
  // Feeds also list one train under two names. Two trains cannot use one track in the same minute,
  // so a copy without live data gives way to the live one.
  const all = [...best.values()];
  const live = new Map<string, Train[]>();
  const hop = (t: Train) => `${t.kind}|${t.from.lat.toFixed(1)},${t.from.lon.toFixed(1)}`;
  for (const t of all) if (t.live) live.set(hop(t), [...(live.get(hop(t)) ?? []), t]);
  return all.filter((t) => t.live || !live.get(hop(t))?.some((o) =>
    km([o.from.lon, o.from.lat], [t.from.lon, t.from.lat]) < 0.7 && km([o.to.lon, o.to.lat], [t.to.lon, t.to.lat]) < 0.7 &&
    o.planned.every((at, i) => Math.abs(at - t.planned[i]) <= 60_000)));
}

/** Merges the same departure listed by two feeds, keeping the one with live data. */
export function mergeBoard(rows: StopTime[], arrivals: boolean): StopTime[] {
  const best = new Map<string, StopTime>();
  for (const row of rows) {
    if (!kindOf(row.mode)) continue;
    const planned = arrivals ? row.place.scheduledArrival : row.place.scheduledDeparture;
    if (!planned) continue;
    const number = row.tripShortName?.replace(/^0+/, '') || row.tripId;
    const key = `${trainName(row.displayName)}|${number}|${planned}`;
    const other = best.get(key);
    const score = (r: StopTime) => rank({ id: r.tripId, live: r.realTime });
    if (!other || score(row) > score(other)) best.set(key, row);
  }
  // Planned order, as on the boards in the station.
  const time = (r: StopTime) =>
    Date.parse((arrivals ? r.place.scheduledArrival : r.place.scheduledDeparture) ?? '');
  return [...best.values()].sort((a, b) => time(a) - time(b));
}

export function tripStops(legs: Leg[]): Place[] {
  const stops: Place[] = [];
  for (const leg of legs) {
    const list = [leg.from, ...(leg.intermediateStops ?? []), leg.to];
    const last = stops[stops.length - 1];
    if (last && last.stopId === list[0].stopId) {
      stops[stops.length - 1] = {
        ...last,
        departure: list[0].departure,
        scheduledDeparture: list[0].scheduledDeparture,
        departureTimestampReason: list[0].departureTimestampReason,
      };
      list.shift();
    }
    stops.push(...list);
  }
  return stops;
}

const hasLive = (reason?: string) =>
  !!reason && reason !== 'NO_RT_DATA' && reason !== 'INCONSISTENT_RT';

/** Delay at a stop, or null when nobody has reported on it. */
export function stopDelay(stop: Place, side: 'arrival' | 'departure'): number | null {
  if (side === 'arrival')
    return hasLive(stop.arrivalTimestampReason)
      ? delayMinutes(stop.arrival, stop.scheduledArrival)
      : null;
  return hasLive(stop.departureTimestampReason)
    ? delayMinutes(stop.departure, stop.scheduledDeparture)
    : null;
}

export interface Progress {
  /** Index of the next stop to arrive at, or the stop the train is standing at. */
  next: number;
  state: 'before' | 'moving' | 'standing' | 'finished';
}

export function progress(stops: Place[], now: number): Progress {
  const last = stops.length - 1;
  const served = stops.map((s, i) => ({ s, i })).filter(({ s }) => !s.cancelled);
  for (const { s, i } of served) {
    const arr = Date.parse(s.arrival ?? s.departure ?? '');
    const dep = Date.parse(s.departure ?? s.arrival ?? '');
    if (now < arr) return { next: i, state: i === served[0].i ? 'before' : 'moving' };
    if (now < dep) return { next: i, state: 'standing' };
  }
  return { next: last, state: 'finished' };
}

/** Finds a train from its stop list, for trains the map has not loaded. */
export function tripPosition(stops: Place[], path: LngLat[], now: number): LngLat | null {
  if (!stops.length) return null;
  const { next, state } = progress(stops, now);
  const point = (s: Place): LngLat => [s.lon, s.lat];
  if (state !== 'moving') return point(stops[next]);
  let prev = next - 1;
  while (prev > 0 && stops[prev].cancelled) prev--;
  const a = stops[prev];
  const b = stops[next];
  const dep = Date.parse(a.departure ?? '');
  const arr = Date.parse(b.arrival ?? '');
  const share = (now - dep) / Math.max(1, arr - dep);
  const nearest = (p: LngLat) => {
    let index = 0;
    let min = Infinity;
    path.forEach((q, i) => {
      const d = km(p, q);
      if (d < min) [min, index] = [d, i];
    });
    return index;
  };
  let part: LngLat[] = [];
  if (path.length > 1) part = path.slice(nearest(point(a)), nearest(point(b)) + 1);
  if (part.length < 2) part = [point(a), point(b)];
  return along(part, cumulative(part), share).at;
}

export function inside(point: LngLat, rings: number[][][]): boolean {
  return rings.some((ring) => {
    let hit = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [xi, yi] = ring[i];
      const [xj, yj] = ring[j];
      if (yi > point[1] !== yj > point[1] && point[0] < ((xj - xi) * (point[1] - yi)) / (yj - yi) + xi)
        hit = !hit;
    }
    return hit;
  });
}

export interface Box {
  west: number;
  south: number;
  east: number;
  north: number;
}

export const contains = (outer: Box, inner: Box) =>
  outer.west <= inner.west &&
  outer.east >= inner.east &&
  outer.south <= inner.south &&
  outer.north >= inner.north;

export const GERMANY: Box = { west: 5.8, south: 47.2, east: 15.1, north: 55.1 };

/**
 * What to request for a view. The service filters by its own zoom value: 6 returns
 * long-distance trains, 7 adds regional, 8 adds S-Bahn. From 9 it would add every bus,
 * so we never go higher.
 */
export function requestFor(view: Box, mapZoom: number): { box: Box; zoom: number; precision: number } {
  if (mapZoom < 7) return { box: GERMANY, zoom: 6, precision: 3 };
  // At least about 9 km each way. Close up, a train would otherwise leave the loaded area within seconds.
  const padX = Math.max((view.east - view.west) * 0.25, 0.13);
  const padY = Math.max((view.north - view.south) * 0.25, 0.08);
  return {
    box: {
      west: view.west - padX,
      east: view.east + padX,
      south: view.south - padY,
      north: view.north + padY,
    },
    zoom: mapZoom < 8.5 ? 7 : 8,
    precision: mapZoom < 10 ? 4 : 5,
  };
}
