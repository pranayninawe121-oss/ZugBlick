// Logic behind connections, nearby trains, the logbook and guesses. No DOM and no network.
import { say } from './words.ts';
import { km, positionOf, type LngLat, type Place, type Train } from './model.ts';

const MINUTE = 60_000;

// ---------------------------------------------------------------- connections

export type Verdict = 'safe' | 'tight' | 'missed' | 'cancelled';

/** Under this many minutes a change counts as tight. A rule of thumb, not a promise. */
export const TIGHT = 6;

export function connection(arrival: number, departure: number, cancelled = false): { verdict: Verdict; minutes: number } {
  const minutes = Math.floor((departure - arrival) / MINUTE);
  return { minutes, verdict: cancelled ? 'cancelled' : minutes < 1 ? 'missed' : minutes < TIGHT ? 'tight' : 'safe' };
}

/** Finds a station in a stop list. Feeds give each platform its own id, so nearby counts too. */
export function findStop(stops: Place[], wanted: { id?: string; name?: string; lat?: number; lon?: number }, label: (raw: string) => string): number {
  let index = stops.findIndex((s) => !!wanted.id && s.stopId === wanted.id);
  if (index < 0 && wanted.name) index = stops.findIndex((s) => label(s.name) === wanted.name);
  if (index < 0 && wanted.lat !== undefined && wanted.lon !== undefined)
    index = stops.findIndex((s) => km([s.lon, s.lat], [wanted.lon!, wanted.lat!]) < 0.5);
  return index;
}

// ---------------------------------------------------------------- what's that train?

export interface Pass { train: Train; at: number; km: number }

/** When a train comes closest to a point before its next stop, within the next quarter of an hour. */
export function approach(train: Train, me: LngLat, now: number, horizon = 15 * MINUTE): Pass {
  let best: Pass = { train, at: now, km: km(me, positionOf(train, now).at) };
  const end = Math.min(train.arr, now + horizon);
  for (let t = now + 5000; t <= end; t += 5000) {
    const d = km(me, positionOf(train, t).at);
    if (d < best.km) best = { train, at: t, km: d };
  }
  return best;
}

/** Trains that will pass within `reach` km, soonest first. */
export const passing = (trains: Train[], me: LngLat, now: number, reach = 1.5): Pass[] =>
  trains.filter((t) => t.path.some((p) => km(p, me) < 60)).map((t) => approach(t, me, now))
    .filter((p) => p.km <= reach).sort((a, b) => a.at - b.at || a.km - b.km);

// ---------------------------------------------------------------- day and night

/** True while the sun is up at a place. Good to within a few minutes. */
export function isDay([lon, lat]: LngLat, now: number): boolean {
  const rad = Math.PI / 180;
  const days = now / 86_400_000 + 2440587.5 - 2451545;
  const mean = (357.529 + 0.98560028 * days) * rad;
  const sun = (280.459 + 0.98564736 * days + 1.915 * Math.sin(mean) + 0.02 * Math.sin(2 * mean)) * rad;
  const tilt = 23.439 * rad;
  const dec = Math.asin(Math.sin(tilt) * Math.sin(sun));
  const ra = Math.atan2(Math.cos(tilt) * Math.sin(sun), Math.cos(sun));
  const hour = (280.46061837 + 360.98564736629 * days + lon) * rad - ra;
  const height = Math.asin(Math.sin(lat * rad) * Math.sin(dec) + Math.cos(lat * rad) * Math.cos(dec) * Math.cos(hour));
  return height / rad > -0.83;
}

// ---------------------------------------------------------------- logbook

export interface LogEntry { id: string; name: string; from: string; to: string; due: number; km: number; delay: number | null; settled: boolean }

/** Length of the journey between two stops, following the track where it is known. */
export function tripKm(stops: Place[], path: LngLat[], from: number, to: number): number {
  const point = (s: Place): LngLat => [s.lon, s.lat];
  const nearest = (p: LngLat) => path.reduce((best, q, i) => (km(p, q) < km(p, path[best]) ? i : best), 0);
  let line = path.length > 1 ? path.slice(nearest(point(stops[from])), nearest(point(stops[to])) + 1) : [];
  if (line.length < 2) line = stops.slice(from, to + 1).map(point);
  return Math.round(line.slice(1).reduce((sum, p, i) => sum + km(line[i], p), 0));
}

export function totals(log: LogEntry[]) {
  return {
    trips: log.length,
    km: log.reduce((n, e) => n + e.km, 0),
    stations: new Set(log.flatMap((e) => [e.from, e.to])).size,
    lost: log.reduce((n, e) => n + Math.max(0, e.delay ?? 0), 0),
  };
}

// ---------------------------------------------------------------- guesses

export interface Guess { id: string; name: string; stop: string; due: number; guess: number; friend?: number; actual?: number | null }

export function points(guess: number, actual: number): number {
  const off = Math.abs(guess - actual);
  return off === 0 ? 10 : off <= 2 ? 6 : off <= 5 ? 3 : 0;
}

// ---------------------------------------------------------------- punctuality seen on this device

/** Train name, then day, then the last delay seen that day. */
export type Seen = Record<string, Record<string, number>>;

export function remember(seen: Seen, name: string, day: string, delay: number): Seen {
  const days = { ...seen[name], [day]: delay };
  const recent = Object.keys(days).sort().slice(-30);
  return { ...seen, [name]: Object.fromEntries(recent.map((d) => [d, days[d]])) };
}

export function record(seen: Seen, name: string): string | undefined {
  const days = Object.values(seen[name] ?? {});
  if (days.length < 2) return undefined;
  return say('On time on {n} of the {days} days you looked', { n: days.filter((d) => d < 6).length, days: days.length });
}

// ---------------------------------------------------------------- out of the window

export interface Sight { name: string; at: LngLat; kind: 'town' | 'water' }

export function describeView(sights: Sight[], at: LngLat): string {
  const near = (kind: Sight['kind'], reach: number) => sights.filter((s) => s.kind === kind)
    .map((s) => ({ name: s.name, d: km(at, s.at) })).filter((s) => s.d <= reach).sort((a, b) => a.d - b.d)[0]?.name;
  const town = near('town', 6);
  const water = near('water', 1);
  return town && water ? say('Passing {town}, by the water: {water}', { town, water }) : town ? say('Passing {town}', { town }) : water ? say('By the water: {water}', { water }) : '';
}

