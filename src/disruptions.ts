// What is going wrong at the big stations. No DOM and no network.
import { km, mergeBoard, statusOf, stopDelay, trainName, type LngLat, type Place, type StopTime, type Train } from './model.ts';

export interface Hub { name: string; region: string; at: LngLat }

/** One big station for each part of the country. The app looks up their ids, which feeds change. */
export const HUBS: Hub[] = [
  { name: 'Berlin Hbf', region: 'Berlin and Brandenburg', at: [13.3695, 52.5256] },
  { name: 'Hamburg Hbf', region: 'North', at: [10.0069, 53.5527] },
  { name: 'Hannover Hbf', region: 'Lower Saxony', at: [9.741, 52.3768] },
  { name: 'Köln Hbf', region: 'Rhine and Ruhr', at: [6.9587, 50.943] },
  { name: 'Frankfurt (Main) Hbf', region: 'Hesse and Rhine-Main', at: [8.6638, 50.1071] },
  { name: 'Leipzig Hbf', region: 'Saxony and Thuringia', at: [12.382, 51.3455] },
  { name: 'Stuttgart Hbf', region: 'Baden-Württemberg', at: [9.1833, 48.7852] },
  { name: 'München Hbf', region: 'Bavaria', at: [11.5576, 48.1406] },
];

/** The best match for a hub among search results: close by, and served by long-distance trains. */
export function pickHub<T extends { id: string; lat: number; lon: number; modes?: string[] }>(hub: Hub, matches: T[]): T | undefined {
  return matches
    .filter((m) => m.modes?.some((x) => x === 'HIGHSPEED_RAIL' || x === 'LONG_DISTANCE') && km(hub.at, [m.lon, m.lat]) < 1.5)
    .sort((a, b) => km(hub.at, [a.lon, a.lat]) - km(hub.at, [b.lon, b.lat]))[0];
}

const bare = (track: string) => track.replace(/^(Gl\.|Gleis)\s*/i, '').trim();

/**
 * The old and new platform when a train has moved. Some feeds write platform 2 as "92",
 * which is a code and not a change.
 */
export function platformChange(stop: Place): { from: string; to: string } | null {
  if (!stop.track || !stop.scheduledTrack) return null;
  const [from, to] = [bare(stop.scheduledTrack), bare(stop.track)];
  if (from === to || (from.length > to.length && from.endsWith(to) && Number(from) > 40)) return null;
  return { from, to };
}

export type Level = 'heavy' | 'some' | 'fine';
export interface HubReport { hub: Hub; id: string; total: number; cancelled: StopTime[]; late: StopTime[]; moved: StopTime[]; level: Level }

const isOff = (r: StopTime) => r.cancelled || r.tripCancelled;

export function report(hub: Hub, id: string, stopTimes: StopTime[]): HubReport {
  const rows = mergeBoard(stopTimes, false);
  const cancelled = rows.filter(isOff);
  const late = rows.filter((r) => !isOff(r) && statusOf(stopDelay(r.place, 'departure')) === 'verylate');
  const moved = rows.filter((r) => !isOff(r) && platformChange(r.place));
  const share = rows.length ? (cancelled.length + late.length) / rows.length : 0;
  const level: Level = share >= 0.25 ? 'heavy' : share >= 0.1 ? 'some' : 'fine';
  return { hub, id, total: rows.length, cancelled, late, moved, level };
}

/** A train cancelled along its whole route shows up at several stations. List it once. */
export function once(rows: { row: StopTime; hub: Hub }[]): { row: StopTime; hub: Hub }[] {
  const seen = new Set<string>();
  return rows.filter(({ row }) => {
    const key = /^(ICE|IC|EC|ECE|RJX?|NJ|EN|TGV)\s*\d/.test(row.displayName) ? trainName(row.displayName) : row.tripId;
    return !seen.has(key) && !!seen.add(key);
  });
}

/** The number on the tab: trains at least 20 minutes late, plus known cancellations. */
export const troubleCount = (trains: Train[], reports: HubReport[]): number =>
  trains.filter((t) => statusOf(t.delay) === 'verylate').length + once(reports.flatMap((r) => r.cancelled.map((row) => ({ row, hub: r.hub })))).length;
