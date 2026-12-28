// How punctual a train has been, from public/history.json. No DOM and no network.

export interface History { from: string; to: string; stations: string[]; trains: Record<string, number[][]> }
export interface Past { days: number; ran: number; late: number; cancelled: number; typical: number; bad: number; share: number }

/** Feeds write one station as "Berlin Hbf", "Berlin Hauptbahnhof" or "Berlin Hbf (tief)". */
export const stationKey = (name: string): string =>
  name.toLowerCase().replace(/hauptbahnhof/g, 'hbf').replace(/\((tief|main)\)/g, (_, w) => (w === 'main' ? 'main' : '')).replace(/[^a-zäöüß0-9]/g, '');

/** Past arrivals of a train at one stop, or undefined when there is too little to go on. */
export function pastAt(history: History, train: string, station: string): Past | undefined {
  const key = stationKey(station);
  const rows = history.trains[train] ?? [];
  const row = rows.find((r) => stationKey(history.stations[r[0]]) === key);
  // A stop served on few days, such as during a diversion, says little about the usual journey.
  if (!row || row[1] < Math.max(...rows.map((r) => r[1])) / 4) return undefined;
  const [, days, late, cancelled, typical, bad] = row;
  const ran = days - cancelled;
  return ran > 0 ? { days, ran, late, cancelled, typical, bad, share: Math.round((late / ran) * 100) } : undefined;
}

/** European timetables change on the Sunday after the second Saturday in December. */
export function timetableChange(year: number): string {
  const first = new Date(Date.UTC(year, 11, 1)).getUTCDay();
  return `${year}-12-${String(1 + ((6 - first + 7) % 7) + 8).padStart(2, '0')}`;
}

/** True when the history ends before the timetable in force today began. */
export const outdated = (history: History, today: string): boolean =>
  [Number(today.slice(0, 4)) - 1, Number(today.slice(0, 4))].map(timetableChange).some((c) => history.to < c && c <= today);
