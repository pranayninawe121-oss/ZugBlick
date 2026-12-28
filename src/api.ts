import type { Box, Leg, Segment, StopTime } from './model.ts';

// Transitous is run by volunteers. Read https://transitous.org/api/ before adding calls.
const BASE = 'https://api.transitous.org/api/';
const RAIL = 'HIGHSPEED_RAIL,LONG_DISTANCE,NIGHT_RAIL,REGIONAL_FAST_RAIL,REGIONAL_RAIL,SUBURBAN';

export class ApiError extends Error {
  status: number;
  constructor(status: number) {
    super(`Transitous answered ${status}`);
    this.status = status;
  }
}

async function get<T>(path: string, params: Record<string, string>, signal?: AbortSignal): Promise<T> {
  const timeout = AbortSignal.timeout(20000);
  const response = await fetch(`${BASE}${path}?${new URLSearchParams(params)}`, {
    signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
  });
  if (!response.ok) throw new ApiError(response.status);
  return response.json() as Promise<T>;
}

export const fetchSegments = (box: Box, zoom: number, precision: number, now: number, signal: AbortSignal) =>
  get<Segment[]>(
    'v5/map/trips',
    {
      zoom: String(zoom),
      precision: String(precision),
      // The service wants the lower-right corner as min and the upper-left as max.
      min: `${box.south.toFixed(4)},${box.east.toFixed(4)}`,
      max: `${box.north.toFixed(4)},${box.west.toFixed(4)}`,
      startTime: new Date(now).toISOString(),
      endTime: new Date(now + 120000).toISOString(),
    },
    signal,
  );

export const fetchTrip = (tripId: string, signal: AbortSignal) =>
  get<{ legs: Leg[] }>('v5/trip', { tripId, language: 'de' }, signal);

export const fetchBoard = (stopId: string, arrivals: boolean, signal: AbortSignal, from?: number) =>
  get<{ stopTimes: StopTime[]; place: { name: string; lat: number; lon: number } }>(
    'v5/stoptimes',
    { stopId, n: '40', mode: RAIL, arriveBy: String(arrivals), direction: 'LATER', language: 'de', ...(from ? { time: new Date(from).toISOString() } : {}) },
    signal,
  );

/** Departures at a big station, without the S-Bahn that would crowd out everything else. */
export const fetchHub = (stopId: string, signal: AbortSignal) =>
  get<{ stopTimes: StopTime[] }>(
    'v5/stoptimes',
    { stopId, n: '40', mode: RAIL.replace(',SUBURBAN', ''), arriveBy: 'false', direction: 'LATER', language: 'de' },
    signal,
  );

export interface Match {
  type: string;
  name: string;
  id: string;
  lat: number;
  lon: number;
  country?: string;
  modes?: string[];
  areas?: { name: string; default: boolean }[];
}

export const fetchStations = (text: string, signal: AbortSignal) =>
  get<Match[]>('v1/geocode', { text, type: 'STOP', language: 'de' }, signal);
