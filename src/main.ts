import 'maplibre-gl/dist/maplibre-gl.css';
import '@fontsource-variable/archivo/wdth.css';
import './style.css';
import { ApiError, fetchBoard, fetchHub, fetchSegments, fetchStations, fetchTrip, type Match } from './api.ts';
import { HUBS, once, pickHub, platformChange, report, troubleCount, type HubReport, type Level } from './disruptions.ts';
import { flaps } from './flaps.ts';
import outline from './germany.json';
import { MAPS, TILT, TrainMap, type MapKind, type Theme } from './map.ts';
import {
  connection, describeView, findStop, isDay, passing, points, record, remember, totals, tripKm, TIGHT,
  type Guess, type LogEntry, type Seen, type Verdict,
} from './extras.ts';
import { outdated, pastAt, type History } from './history.ts';
import { APP_NAME, CREATED_BY } from './name.ts';
import { logo } from './train.ts';
import {
  buildTrains, contains, decodePolyline, headingOf, inside, km, speedOf, kindOf, mergeBoard, positionOf, progress, requestFor,
  stationName, statusOf, stopDelay, trainName, tripPosition, tripStops,
  type Box, type Kind, type Leg, type LngLat, type Place, type Segment, type Status, type StopTime, type Train,
} from './model.ts';

const REFRESH = 60_000;
const REPO = (import.meta.env.VITE_REPO as string | undefined) ?? '';
const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

type Child = Node | string | null | false;
function el(tag: string, props: Record<string, unknown> = {}, ...children: Child[]): HTMLElement {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value === undefined || value === null) continue;
    if (key.startsWith('on')) node.addEventListener(key.slice(2), value as EventListener);
    else node.setAttribute(key, String(value));
  }
  // Text always goes in as text, never as HTML: names come from outside feeds.
  node.append(...children.filter((c): c is Node | string => !!c));
  return node;
}

const clock = new Intl.DateTimeFormat('de-DE', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Berlin' });
const time = (iso?: string) => (iso ? clock.format(new Date(iso)) : '');

/** Reads a saved list or table, falling back when it is missing or damaged. */
function recall<T extends object>(key: string, empty: T): T {
  try {
    const value: unknown = JSON.parse(store(key) ?? 'null');
    return value && typeof value === 'object' && Array.isArray(value) === Array.isArray(empty) ? (value as T) : empty;
  } catch {
    return empty;
  }
}

function store(key: string, value?: string): string | null {
  try {
    if (value !== undefined) localStorage.setItem(key, value);
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------- state

type Ref = { id: string; name: string };
type View =
  | { type: 'home' }
  | { type: 'about' }
  | { type: 'near' }
  | { type: 'log' }
  | { type: 'trouble' }
  | { type: 'connect'; a?: Ref; stop?: Ref; b?: Ref }
  /** `to` is where the sharer gets off. `guess` is a friend's guess at the delay. */
  | { type: 'train'; id: string; name: string; to?: string; guess?: number }
  | { type: 'station'; id: string; name: string };

let map: TrainMap;
let trains: Train[] = [];
/** The last list for all of Germany, kept while the map is zoomed in. */
let national: Train[] = [];
let reports: HubReport[] = [];
let reportsAt = 0;
let reportsMissing = 0;
let hubIds = {} as Record<string, string>;
let view: View = { type: 'home' };
/** How far the panel is pulled up. */
let size: 'closed' | 'half' | 'tall' = 'half';
let follow = false;
let ride: { frame: number; bearing: number; checked: number } | null = null;
/** Time picked on the route slider, or null for now. */
let scrub: number | null = null;
let scrubbing = false;
let hoverId: string | null = null;
let segments: { list: Segment[]; precision: number } = { list: [], precision: 5 };
const muted = new Set<Status>();
let me: LngLat | null = null;
let trip: { legs: Leg[]; stops: Place[]; path: LngLat[] } | null = null;
let board: { rows: StopTime[]; arrivals: boolean } | null = null;
let arrivals = false;
let detailError = '';
/** The two trains of a connection, once loaded. */
let change: { a: Place[]; b: Place[] | null } | null = null;
/** Which form is open under the train's buttons. */
let form: 'share' | 'log' | 'guess' | null = null;
let formFrom = '';
let formTo = '';
let formGuess = 5;
let lastDelay: { id: string; delay: number } | null = null;
let loaded: { box: Box; zoom: number } | null = null;
let updated = 0;
let mapRequest: AbortController | null = null;
let detailRequest: AbortController | null = null;
let failures = 0;
let mapTimer = 0;
const shown: Record<Kind, boolean> = { long: true, regional: true, suburban: true };
/** Automatic follows the sun: the night colours come on at dusk. */
let mode = ((m) => (m === 'light' || m === 'dark' ? m : 'auto'))(store('theme')) as Theme | 'auto';
const themeNow = (): Theme => (mode !== 'auto' ? mode : isDay(me ?? [10.4, 51.2], Date.now()) ? 'light' : 'dark');
let theme: Theme = themeNow();
document.documentElement.dataset.theme = theme;
let mapKind: MapKind = MAPS.find((k) => k === store('map')) ?? 'simple';
let deep = store('depth') === 'on';
document.documentElement.dataset.map = mapKind;

const visible = () => {
  const chosen = selectedTrain();
  return trains.filter((t) => t === chosen || (shown[t.kind] && !muted.has(statusOf(t.delay))));
};
const selected = () => (view.type === 'train' ? view.id : null);

// ---------------------------------------------------------------- saved

type Saved = { type: 'train'; name: string } | { type: 'station'; name: string; id: string };
let saved: Saved[] = [];
try {
  const list: unknown = JSON.parse(store('saved') ?? '[]');
  if (Array.isArray(list)) saved = list.filter((s) => s && typeof s.name === 'string' && (s.type === 'train' || typeof s.id === 'string'));
} catch { /* start with an empty list */ }

type Link = { a: Ref; stop: Ref; b: Ref; at: number };
let links = recall<Link[]>('connections', []).filter((l) => l?.a && l.stop && l.b && Date.now() - l.at < 86_400_000);
let log = recall<LogEntry[]>('log', []).filter((e) => e && typeof e.name === 'string' && typeof e.km === 'number');
let guesses = recall<Guess[]>('guesses', []).filter((g) => g && typeof g.name === 'string' && typeof g.guess === 'number');
let seen = recall<Seen>('seen', {});
hubIds = recall<Record<string, string>>('hubs', {});
const keep = () => {
  store('connections', JSON.stringify(links));
  store('log', JSON.stringify(log));
  store('guesses', JSON.stringify(guesses));
};

/** Regional trains share one name, so only numbered long-distance trains can be saved. */
const savable = (): Saved | null =>
  view.type === 'station' ? { type: 'station', name: view.name, id: view.id }
  : view.type === 'train' && /^(ICE|IC|EC|ECE|RJX?|NJ|EN|FLX|TGV|THA|EST)\s*\d+/.test(view.name) ? { type: 'train', name: view.name }
  : null;
const isSaved = (s: Saved) => saved.some((x) => x.type === s.type && x.name === s.name);
function toggleSaved(s: Saved) {
  const had = isSaved(s);
  saved = had ? saved.filter((x) => !(x.type === s.type && x.name === s.name)) : [s, ...saved].slice(0, 20);
  store('saved', JSON.stringify(saved));
  toast(had ? 'Removed from saved' : 'Saved. Find it on the start panel.');
  render();
}

/** Feeds can list one train twice, so a link may name the copy that was merged away. */
function selectedTrain(): Train | undefined {
  if (view.type !== 'train') return undefined;
  const { id, name } = view;
  return trains.find((t) => t.id === id) ?? trains.find((t) => t.kind === 'long' && t.name === name);
}

let toastTimer = 0;
function toast(message: string) {
  const node = $('toast');
  node.textContent = message;
  node.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => (node.hidden = true), 3500);
}

// ---------------------------------------------------------------- loading

function viewBox(): Box {
  const b = map.gl.getBounds();
  const box = { west: b.getWest(), south: b.getSouth(), east: b.getEast(), north: b.getNorth() };
  if (map.gl.getPitch() < 5) return box;
  // A tilted view reaches far towards the horizon. Only ask for trains in the nearer part.
  const { lng, lat } = map.gl.getCenter();
  const across = ((Math.max(innerWidth, innerHeight) / 512) * 360) / 2 ** map.gl.getZoom();
  const up = across * Math.cos((lat * Math.PI) / 180);
  return { west: Math.max(box.west, lng - across), east: Math.min(box.east, lng + across), south: Math.max(box.south, lat - up), north: Math.min(box.north, lat + up) };
}

function rebuild(now: number) {
  const land = outline as number[][][];
  trains = buildTrains(segments.list, segments.precision, now).filter((t) =>
    [positionOf(t, now).at, [t.from.lon, t.from.lat] as LngLat, [t.to.lon, t.to.lat] as LngLat].some((p) => inside(p, land)),
  );
}

/** Notes how late saved trains are, on this device only, to build up a picture over time. */
function noteDelays() {
  const day = today();
  for (const s of saved) {
    const train = s.type === 'train' && trains.find((t) => t.name === s.name);
    if (train && train.delay !== null) seen = remember(seen, train.name, day, train.delay);
  }
  store('seen', JSON.stringify(seen));
}

let pastData: History | null = null;
let historyAsked = false;
/** Past punctuality is one file, fetched the first time it is needed. */
async function loadHistory() {
  if (historyAsked) return;
  historyAsked = true;
  try {
    const response = await fetch('./history.json', { signal: AbortSignal.timeout(20_000) });
    if (!response.ok) return;
    const data = (await response.json()) as History;
    if (!data.trains || !data.stations) return;
    pastData = data;
    render();
  } catch { /* The app works without it. */ }
}
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Berlin' }).format(Date.now());

/** Brings logbook trips and guesses up to date with what a train's stop list now says. */
function settle(id: string, stops: Place[]) {
  const now = Date.now();
  const at = (name: string) => stops[findStop(stops, { name }, stationName)];
  for (const e of log.filter((e) => e.id === id && !e.settled)) {
    const stop = at(e.to);
    if (!stop) continue;
    e.due = Date.parse(stop.arrival ?? '') || e.due;
    e.delay = stopDelay(stop, 'arrival');
    e.settled = now >= e.due;
  }
  for (const g of guesses.filter((g) => g.id === id && g.actual === undefined)) {
    const stop = at(g.stop);
    if (!stop) continue;
    g.due = Date.parse(stop.arrival ?? '') || g.due;
    if (now >= g.due) g.actual = stopDelay(stop, 'arrival');
  }
  keep();
}

/** Looks up finished journeys, a few at a time to go easy on the live service. */
async function settleDue(signal: AbortSignal) {
  const now = Date.now();
  const due = [...log.filter((e) => !e.settled && e.due < now), ...guesses.filter((g) => g.actual === undefined && g.due < now)];
  for (const id of [...new Set(due.map((x) => x.id))].slice(0, 3)) {
    try {
      settle(id, tripStops((await fetchTrip(id, signal)).legs));
    } catch (error) {
      if (!(error instanceof ApiError && error.status === 404)) throw error;
      // The timetable has dropped this journey, so its result will never come.
      log.forEach((e) => { if (e.id === id) e.settled = true; });
      guesses.forEach((g) => { if (g.id === id) g.actual ??= null; });
      keep();
    }
  }
}

async function loadTrains() {
  clearTimeout(mapTimer);
  if (document.hidden) return;
  const wanted = requestFor(viewBox(), map.gl.getZoom());
  mapRequest?.abort();
  const request = (mapRequest = new AbortController());
  try {
    const now = Date.now();
    const list = await fetchSegments(wanted.box, wanted.zoom, wanted.precision, now, request.signal);
    if (request !== mapRequest) return;
    segments = { list, precision: wanted.precision };
    rebuild(now);
    loaded = wanted;
    updated = Date.now();
    failures = 0;
    if (wanted.zoom === 6) national = trains;
    noteDelays();
    drawTabs();
    drawStations();
    draw();
    if (view.type === 'home' || view.type === 'near' || view.type === 'trouble') render();
  } catch (error) {
    if (request !== mapRequest) return;
    failures++;
    toast(
      error instanceof ApiError && error.status === 429
        ? 'The live data service is busy. Trying again soon.'
        : updated
          ? `Live update failed. Showing data from ${clock.format(updated)}.`
          : 'Live data is not loading. Trying again soon.',
    );
    if (view.type === 'home') render();
  }
  // Wait longer after each failure so a struggling service is not hammered.
  mapTimer = window.setTimeout(loadTrains, Math.min(REFRESH * 2 ** Math.min(failures, 3), 600_000));
}

const HUB_REFRESH = 180_000;

/** Checks the big stations, three at a time, and no more often than every three minutes. */
async function loadReports(signal: AbortSignal) {
  if (Date.now() - reportsAt < HUB_REFRESH && reports.length) return;
  const queue = [...HUBS];
  const found: HubReport[] = [];
  let failed: unknown = null;
  const worker = async () => {
    for (let hub = queue.shift(); hub; hub = queue.shift()) {
      try {
        let id = hubIds[hub.name];
        if (!id) {
          id = pickHub(hub, await fetchStations(hub.name, signal))?.id ?? '';
          if (!id) continue;
          hubIds[hub.name] = id;
          store('hubs', JSON.stringify(hubIds));
        }
        found.push(report(hub, id, (await fetchHub(id, signal)).stopTimes));
      } catch (error) {
        if (signal.aborted) throw error;
        // An id can go out of date. Forget it, and look it up again next time.
        if (error instanceof ApiError && error.status >= 400 && error.status < 500 && error.status !== 429) delete hubIds[hub.name];
        failed = error;
      }
    }
  };
  await Promise.all([worker(), worker(), worker()]);
  if (!found.length) throw failed ?? new Error('No station answered');
  const rank: Record<Level, number> = { heavy: 0, some: 1, fine: 2 };
  reports = found.sort((a, b) => rank[a.level] - rank[b.level] || b.cancelled.length + b.late.length - a.cancelled.length - a.late.length);
  reportsMissing = HUBS.length - found.length;
  reportsAt = Date.now();
}

const drawHubs = () => map.setHubs(view.type !== 'trouble' ? [] : reports.map((r) => ({ id: r.id, name: r.hub.name, at: r.hub.at, level: r.level, count: r.cancelled.length + r.late.length })));

function checkView() {
    const wanted = requestFor(viewBox(), map.gl.getZoom());
    const box = map.gl.getZoom() < 7 ? wanted.box : viewBox();
    if (!loaded || loaded.zoom !== wanted.zoom || !contains(loaded.box, box)) void loadTrains();
}

let moveTimer = 0;
function moved() {
  if (ride) return; // The ride checks for itself, because its camera never rests.
  clearTimeout(moveTimer);
  moveTimer = window.setTimeout(checkView, 600);
}

async function loadDetail(first = false) {
  if (document.hidden) return;
  detailRequest?.abort();
  const request = (detailRequest = new AbortController());
  const current = view;
  try {
    if (current.type === 'train') {
      const { legs } = await fetchTrip(current.id, request.signal);
      if (request !== detailRequest) return;
      const path = legs.flatMap((l) => (l.legGeometry ? decodePolyline(l.legGeometry.points, l.legGeometry.precision) : []));
      trip = { legs, stops: tripStops(legs), path };
      settle(current.id, trip.stops);
      const delay = stopDelay(trip.stops[progress(trip.stops, Date.now()).next], 'arrival');
      if (delay !== null) {
        if (lastDelay?.id === current.id && Math.abs(delay - lastDelay.delay) >= 2)
          toast(`${current.name} is now ${delay > 0 ? `${delay} min late` : 'on time'}.`);
        lastDelay = { id: current.id, delay };
      }
      view = { ...current, name: trainName(legs[0]?.displayName ?? current.name) };
      map.setRoute(path, trip.stops);
      if (first) {
        render(true); // The panel's height decides where the map centres.
        const at = pickedAt();
        if (at) flyTo(at, Math.max(map.gl.getZoom(), 8));
      }
    } else if (current.type === 'station') {
      const wantArrivals = arrivals;
      const data = await fetchBoard(current.id, wantArrivals, request.signal);
      if (request !== detailRequest) return;
      board = { rows: mergeBoard(data.stopTimes, wantArrivals), arrivals: wantArrivals };
      if (first) render(true);
      if (first && data.place) flyTo([data.place.lon, data.place.lat], Math.max(map.gl.getZoom(), 11));
    } else if (current.type === 'connect' && current.a) {
      const [a, b] = await Promise.all([current.a, current.b].map((t) => t && fetchTrip(t.id, request.signal)));
      if (request !== detailRequest || !a) return;
      const stops = tripStops(a.legs);
      change = { a: stops, b: b ? tripStops(b.legs) : null };
      const path = a.legs.flatMap((l) => (l.legGeometry ? decodePolyline(l.legGeometry.points, l.legGeometry.precision) : []));
      map.setRoute(path, stops);
      if (current.stop && !current.b) {
        const stop = stops[findStop(stops, current.stop, stationName)];
        const data = await fetchBoard(current.stop.id, false, request.signal, Date.parse(stop?.arrival ?? '') || undefined);
        if (request !== detailRequest) return;
        board = { rows: mergeBoard(data.stopTimes, false), arrivals: false };
        if (first && stop) { render(true); flyTo([stop.lon, stop.lat], 11); }
      }
    } else if (current.type === 'trouble') {
      await loadReports(request.signal);
      if (request !== detailRequest) return;
      drawHubs();
    } else if (current.type === 'log') {
      await settleDue(request.signal);
      if (request !== detailRequest) return;
    } else return;
    detailError = '';
  } catch (error) {
    if (request !== detailRequest) return;
    detailError =
      error instanceof ApiError && error.status === 404
        ? 'The timetable no longer lists this. Links to a train stop working after its journey. Search for it again.'
        : 'This is not loading right now. It will retry in a minute.';
  }
  render(first);
}

// ---------------------------------------------------------------- map drawing

function pickedAt(): LngLat | null {
  const now = Date.now();
  const train = selectedTrain();
  if (train) return positionOf(train, now).at;
  return trip ? tripPosition(trip.stops, trip.path, now) : null;
}

function draw() {
  const now = Date.now();
  const at = view.type === 'train' ? pickedAt() : null;
  const known = selectedTrain();
  let list = visible();
  if (map.gl.getZoom() >= 10) {
    // Close up, trains are redrawn many times a second, so only draw those in sight.
    const b = map.gl.getBounds();
    const w = (b.getEast() - b.getWest()) * 0.3 + 0.02;
    const h = (b.getNorth() - b.getSouth()) * 0.3 + 0.02;
    list = list.filter((t) => {
      const [x, y] = positionOf(t, now).at;
      return x > b.getWest() - w && x < b.getEast() + w && y > b.getSouth() - h && y < b.getNorth() + h;
    });
  }
  map.drawTrains(list, now, hoverId ?? known?.id ?? null, known ? null : at);
  placeMarker();
  tickPanel(now);
  if (follow && at && !map.gl.isMoving()) map.gl.easeTo({ center: at, offset: offset(), duration: 900, easing: (t) => t });
}

/** Slides the small train down the stop list as the real one travels. */
function placeMarker() {
  const list = document.querySelector<HTMLElement>('.stops');
  const marker = list?.querySelector<HTMLElement>('.marker');
  if (!list || !marker || !trip) return;
  const now = Date.now();
  const p = progress(trip.stops, now);
  const rows = list.querySelectorAll<HTMLElement>('li:not(.marker)');
  const top = (i: number) => rows[i].offsetTop + 22;
  let y = top(p.next);
  if (p.state === 'moving') {
    let prev = p.next - 1;
    while (prev > 0 && trip.stops[prev].cancelled) prev--;
    const dep = Date.parse(trip.stops[prev].departure ?? '');
    const arr = Date.parse(trip.stops[p.next].arrival ?? '');
    const share = Math.min(1, Math.max(0, (now - dep) / Math.max(1, arr - dep)));
    if (Number.isFinite(share)) y = top(prev) + (top(p.next) - top(prev)) * share;
  }
  marker.style.top = `${y}px`;
}

function drawStations() {
  const places = new Map<string, Place>();
  for (const t of visible())
    for (const p of [t.from, t.to]) {
      const key = `${p.lat.toFixed(2)},${p.lon.toFixed(2)}`;
      if (!places.has(key)) places.set(key, p);
    }
  map.setStations([...places.values()]);
}

/** Keeps a target clear of the panel: above it on phones, right of it on wide screens. */
const offset = (): [number, number] =>
  innerWidth >= 800 ? [218, 0] : [0, -(size === 'closed' ? 40 : Math.min(innerHeight * 0.3, $('sheet').offsetHeight / 2 - 45))];

function flyTo(center: LngLat, zoom: number) {
  const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
  map.gl.easeTo({ center, zoom, offset: offset(), duration: calm ? 0 : 900 });
}

// ---------------------------------------------------------------- ride along

/** In 3D the camera rides beside the train, to show its side and the view past it. */
const RIDE_ANGLE = 38;

/** Where the ride camera looks. In 3D that is a little behind the front, so the carriages are in view. */
function rideAt(train: Train, now: number): LngLat {
  if (!deep) return positionOf(train, now).at;
  const speed = speedOf(train, now);
  // The map draws the train a moment after the camera moves, so the camera waits for it.
  return positionOf(train, now - 80 - (speed ? Math.min(20_000, (0.09 / speed) * 3_600_000) : 0)).at;
}

function startRide() {
  const train = selectedTrain();
  if (!train) return toast('This train is not on the map right now.');
  const now = Date.now();
  const flat = matchMedia('(prefers-reduced-motion: reduce)').matches;
  follow = false;
  scrub = null;
  map.setGhost(null);
  ride = { frame: 0, bearing: flat ? 0 : headingOf(train, now), checked: now };
  document.body.classList.add('riding');
  $('toast').hidden = true;
  render();
  map.gl.easeTo({ center: rideAt(train, now), zoom: deep ? 16 : 15, pitch: flat ? 0 : deep ? 66 : 62, bearing: ride.bearing + (deep && !flat ? RIDE_ANGLE : 0), offset: [0, innerHeight * 0.1], duration: flat ? 0 : 1800 });
  const begin = () => {
    if (ride && !ride.frame) ride.frame = requestAnimationFrame(rideFrame);
  };
  map.gl.once('moveend', begin);
  window.setTimeout(begin, 2200);
}

function rideFrame() {
  const train = selectedTrain();
  if (!ride) return;
  if (!train) return stopRide();
  const now = Date.now();
  if (map.gl.getPitch() > 1) {
    const turn = ((headingOf(train, now) - ride.bearing + 540) % 360) - 180;
    ride.bearing += turn * 0.03;
  }
  map.gl.jumpTo({ center: rideAt(train, now), bearing: ride.bearing + (deep && map.gl.getPitch() > 1 ? RIDE_ANGLE : 0), padding: { top: innerHeight * 0.2, bottom: 0, left: 0, right: 0 } });
  if (now - ride.checked > 2500) {
    ride.checked = now;
    checkView();
    const text = describeView(map.sights(), positionOf(train, now).at);
    const line = document.querySelector('.passing');
    if (line) line.textContent = text;
  }
  ride.frame = requestAnimationFrame(rideFrame);
}

function stopRide() {
  if (!ride) return;
  cancelAnimationFrame(ride.frame);
  ride = null;
  document.body.classList.remove('riding');
  size = 'half';
  render();
  map.gl.setPadding({ top: 0, bottom: 0, left: 0, right: 0 });
  map.gl.easeTo({ pitch: deep ? TILT : 0, bearing: 0, zoom: 12, duration: 900 });
}

// ---------------------------------------------------------------- navigation

function open(next: View, push = true) {
  $('toast').hidden = true;
  detailRequest?.abort();
  detailRequest = null;
  view = next;
  trip = null;
  board = null;
  detailError = '';
  follow = false;
  stopRide();
  scrub = null;
  scrubbing = false;
  hoverId = null;
  change = null;
  if (form) size = 'half';
  form = null;
  map.setGhost(null);
  if (size === 'closed') size = 'half';
  map.setRoute([], []);
  drawHubs();
  if (push) {
    history.pushState(null, '', hashOf(next));
  }
  render(true);
  draw();
  if (next.type === 'train') void loadHistory();
  if (next.type !== 'home' && next.type !== 'about' && next.type !== 'near') void loadDetail(true);
}

function hashOf(v: View): string {
  const q = new URLSearchParams();
  if (v.type === 'train' || v.type === 'station') {
    q.set(v.type, v.id);
    q.set('name', v.name);
    if (v.type === 'train' && v.to) q.set('to', v.to);
    if (v.type === 'train' && v.guess !== undefined) q.set('guess', String(v.guess));
  } else if (v.type === 'connect' && v.a) {
    for (const key of ['a', 'stop', 'b'] as const) {
      const ref = v[key];
      if (ref) { q.set(key === 'a' ? 'connect' : key, ref.id); q.set(`${key}name`, ref.name); }
    }
  } else return v.type === 'home' ? '#' : `#${v.type}`;
  return `#${q}`;
}

function fromHash(): View {
  const plain = location.hash.slice(1);
  if (plain === 'about' || plain === 'near' || plain === 'log' || plain === 'trouble' || plain === 'connect') return { type: plain };
  const params = new URLSearchParams(location.hash.slice(1));
  const name = params.get('name') ?? '';
  const train = params.get('train');
  const station = params.get('station');
  const ref = (key: string, label: string): Ref | undefined => {
    const id = params.get(key);
    return id ? { id, name: params.get(label) || 'Train' } : undefined;
  };
  const a = ref('connect', 'aname');
  if (a) {
    const stop = ref('stop', 'stopname');
    return { type: 'connect', a, stop, b: stop && ref('b', 'bname') };
  }
  const guess = params.has('guess') ? Math.round(Number(params.get('guess'))) : NaN;
  if (train) return { type: 'train', id: train, name: name || 'Train', to: params.get('to') ?? undefined, guess: guess >= 0 && guess <= 300 ? guess : undefined };
  if (station) return { type: 'station', id: station, name: name || 'Station' };
  return { type: 'home' };
}

/** On an empty connection page, picking a train starts the connection. */
const openTrain = (id: string, name: string) =>
  open(view.type === 'connect' && !view.a ? { type: 'connect', a: { id, name } } : { type: 'train', id, name });
const openStation = (p: { stopId?: string; name: string }) =>
  p.stopId && open({ type: 'station', id: p.stopId, name: stationName(p.name) });

// ---------------------------------------------------------------- panel

function badge(delay: number | null, cancelled = false): HTMLElement {
  if (cancelled) return el('span', { class: 'badge verylate' }, 'Cancelled');
  const text = delay === null ? 'No live data' : delay > 0 ? `+${delay} min` : delay < 0 ? `${-delay} min early` : 'On time';
  return el('span', { class: `badge ${statusOf(delay)}` }, text);
}

function icon(d: string): SVGSVGElement {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  const p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  p.setAttribute('d', d);
  svg.append(p);
  return svg;
}

const head = (title: string, sub: string) =>
  el('div', { class: 'head' },
    el('div', {}, el('h1', {}, title), sub && el('p', {}, sub)),
    saveButton(),
    !ride && el('button', { 'aria-label': size === 'closed' ? 'Show details' : 'Hide details', 'aria-expanded': size !== 'closed', onclick: () => { size = size === 'closed' ? 'half' : 'closed'; render(); } },
      icon(size === 'closed' ? 'M6 15l6-6 6 6' : 'M6 9l6 6 6-6')),
    !['home', 'near', 'log', 'trouble'].includes(view.type) && !(view.type === 'connect' && !view.a) && !ride && el('button', { 'aria-label': 'Close', onclick: () => open(view.type === 'connect' ? { type: 'connect' } : { type: 'home' }) }, icon('M6 6l12 12M18 6L6 18')));

function saveButton(): HTMLElement | null {
  const s = savable();
  if (!s || ride) return null;
  const on = isSaved(s);
  return el('button', { class: on ? 'saved' : '', 'aria-label': on ? 'Remove from saved' : 'Save', 'aria-pressed': on, onclick: () => toggleSaved(s) },
    icon('M12 3.5l2.6 5.3 5.9.9-4.2 4.1 1 5.8-5.3-2.7-5.3 2.7 1-5.8-4.2-4.1 5.9-.9z'));
}

const track = (p: Place): Child => {
  if (!p.track) return null;
  const moved = platformChange(p);
  return moved
    ? el('span', { class: 'moved' }, `Platform ${moved.to}, not ${moved.from}`)
    : `Platform ${p.track.replace(/^(Gl\.|Gleis)\s*/i, '')}`;
};

function trainRow(t: Train, extra?: string) {
  const point = (id: string | null) => () => { hoverId = id; draw(); };
  return el('button', { class: 'row', onclick: () => openTrain(t.id, t.name), onmouseenter: point(t.id), onmouseleave: point(null), onfocus: point(t.id), onblur: point(null) },
    el('b', {}, t.name),
    el('span', {}, `to ${stationName(t.to.name)}`),
    badge(t.delay),
    extra ? el('small', {}, extra) : null);
}

function homeView(): Child[] {
  const all = trains.filter((t) => shown[t.kind]);
  const list = visible();
  const live = all.filter((t) => t.delay !== null);
  const punctual = live.filter((t) => statusOf(t.delay) === 'ontime').length;
  const scope = map.gl.getZoom() < 7 ? 'in Germany' : 'around this area';
  const worst = list.filter((t) => t.delay !== null && t.delay >= 6).sort((a, b) => b.delay! - a.delay!).slice(0, 15);
  const title = updated ? `${list.length} trains` : failures ? 'No live data' : 'Loading';
  const sub = live.length
    ? `${scope[0].toUpperCase()}${scope.slice(1)} now. ${Math.round((punctual / live.length) * 100)}% on time.`
    : failures && !updated ? 'The live service is not answering. Trying again soon.' : '';
  return [
    head(title, sub),
    el('div', { class: 'body' },
      filterRow(),
      all.length > 0 && delayBar(all),
      saved.length > 0 && el('h2', {}, 'Saved'),
      saved.length > 0 && el('div', {}, ...saved.map(savedRow)),
      worst.length > 0 && el('h2', {}, 'Most delayed now'),
      el('div', {}, ...worst.map((t) => trainRow(t))),
      updated > 0 && map.gl.getZoom() < 7 &&
        el('p', { class: 'note' }, 'This view shows long-distance trains. Zoom in for regional trains and S-Bahn.'),
      updated > 0 && el('p', { class: 'note' }, `Updated ${clock.format(updated)}. Positions are estimated from stop times, not GPS.`),
      el('p', { class: 'credit' }, 'Created by ', el('b', {}, CREATED_BY))),
  ];
}

const GROUPS: [Status, string][] = [['ontime', 'On time'], ['late', '6 to 19 min'], ['verylate', '20 min or more'], ['unknown', 'No live data']];

/** Shows how trains are doing. Tapping a group hides or shows it on the map. */
function delayBar(all: Train[]): HTMLElement {
  const count = (s: Status) => all.filter((t) => statusOf(t.delay) === s).length;
  return el('div', { class: 'delays' },
    el('div', { class: 'bar', 'aria-hidden': 'true' }, ...GROUPS.filter(([s]) => count(s)).map(([s]) =>
      el('span', { class: `${s}${muted.has(s) ? ' off' : ''}`, style: `flex-grow:${count(s)}` }))),
    el('div', { class: 'legend', role: 'group', 'aria-label': 'Show trains by delay' }, ...GROUPS.map(([s, label]) =>
      el('button', { 'aria-pressed': !muted.has(s), onclick: () => {
        if (!muted.delete(s)) muted.add(s);
        drawStations(); draw(); render();
      } }, el('i', { class: s }), el('span', {}, label), el('b', {}, String(count(s)))))));
}

function savedRow(s: Saved): HTMLElement {
  if (s.type === 'station') return el('button', { class: 'row', onclick: () => open({ type: 'station', id: s.id, name: s.name }) }, el('b', {}, s.name), el('span'), el('span', { class: 'badge unknown' }, 'Departures'));
  const running = trains.find((t) => t.name === s.name);
  if (running) return trainRow(running, record(seen, s.name));
  return el('button', { class: 'row', onclick: () => toast(map.gl.getZoom() < 7 ? `${s.name} is not running right now.` : 'Show all of Germany to look for this train.') }, el('b', {}, s.name), el('span'), el('span', { class: 'badge unknown' }, 'Not on the map'), el('small', {}, record(seen, s.name) ?? null));
}

/** Describes where a train is at a given time, in words. */
function whereabouts(stops: Place[], at: number): string {
  const p = progress(stops, at);
  if (p.state !== 'moving') return `at ${stationName(stops[p.next].name)}`;
  let prev = p.next - 1;
  while (prev > 0 && stops[prev].cancelled) prev--;
  return `between ${stationName(stops[prev].name)} and ${stationName(stops[p.next].name)}`;
}

/** The whole journey on one line. Drag the train to see where it will be. */
function slider(stops: Place[]): HTMLElement | null {
  const from = Date.parse(stops[0].departure ?? '');
  const to = Date.parse(stops[stops.length - 1].arrival ?? '');
  if (!(to > from)) return null;
  const share = (t: number) => Math.min(1, Math.max(0, (t - from) / (to - from)));
  const input = el('input', { type: 'range', min: 0, max: Math.round((to - from) / 1000), step: 30, 'aria-label': 'Look at another time on this journey' }) as HTMLInputElement;
  const words = el('p', { class: 'when' });
  const back = el('button', { class: 'link', onclick: () => {
    scrub = null;
    map.setGhost(null);
    render();
    const at = pickedAt();
    if (at) flyTo(at, map.gl.getZoom());
  } }, 'Back to now');
  const paint = () => {
    const t = scrub ?? Date.now();
    box.style.setProperty('--x', String(share(t)));
    if (document.activeElement !== input || scrub === null) input.value = String((t - from) / 1000);
    const text = scrub === null ? 'Drag the train to look ahead' : `At ${clock.format(t)} ${whereabouts(stops, t)}`;
    words.textContent = text;
    input.setAttribute('aria-valuetext', scrub === null ? `Now, ${whereabouts(stops, t)}` : text);
    back.hidden = scrub === null;
  };
  const box = el('div', { class: 'journey' },
    el('div', { class: 'line' },
      ...stops.filter((s) => !s.cancelled).map((s) => el('span', { style: `--at:${share(Date.parse(s.departure ?? s.arrival ?? ''))}` })),
      input),
    el('div', { class: 'under' }, words, back));
  input.addEventListener('input', () => {
    scrubbing = true;
    follow = false;
    scrub = from + Number(input.value) * 1000;
    paint();
    const at = trip && tripPosition(trip.stops, trip.path, scrub);
    if (!at) return;
    map.setGhost(at);
    map.gl.easeTo({ center: at, offset: offset(), duration: 160 });
  });
  input.addEventListener('change', () => { scrubbing = false; });
  box.addEventListener('tick', paint);
  paint();
  return box;
}

/** Small updates between full redraws: the countdown, the slider and the ride details. */
function tickPanel(now: number) {
  const box = document.querySelector('.journey');
  if (box && scrub === null) box.dispatchEvent(new Event('tick'));
  const line = document.querySelector('.rideline');
  if (line) line.textContent = rideText(now);
}

function rideText(now: number): string {
  const train = selectedTrain();
  if (!train) return '';
  const speed = speedOf(train, now);
  const minutes = Math.max(0, Math.ceil((train.arr - now) / 60000));
  if (speed === null) return `At ${stationName(now < train.dep ? train.from.name : train.to.name)}`;
  return `${stationName(train.to.name)} in ${minutes} min, averaging ${speed} km/h`;
}

function rideView(name: string): Child[] {
  return [
    head(name, ''),
    el('div', { class: 'ride' }, el('div', {}, el('p', { class: 'rideline' }, rideText(Date.now())), el('p', { class: 'passing' })), el('button', { onclick: stopRide }, 'Leave ride')),
  ];
}

function trainView(id: string, name: string): Child[] {
  const leg = trip?.legs[0];
  const lastStop = trip?.stops[trip.stops.length - 1];
  const sub = lastStop ? `to ${stationName(lastStop.name)}${leg?.agencyName ? `, ${leg.agencyName}` : ''}` : '';
  const out: Child[] = [head(name, sub)];
  if (!trip) {
    out.push(el('div', { class: 'body' }, el('p', { class: 'now' }, detailError || 'Loading stops…')));
    return out;
  }
  const { legs, stops } = trip;
  const dead = legs.every((l) => l.cancelled) || stops.every((s) => s.cancelled);
  const p = progress(stops, Date.now());
  const next = stops[p.next];
  const delay = stopDelay(next, p.state === 'before' || p.state === 'standing' ? 'departure' : 'arrival');
  const place = stationName(next.name);
  const line = dead ? 'This train is cancelled.'
    : p.state === 'before' ? `Leaves ${place} at ${time(next.departure)}.`
    : p.state === 'standing' ? `At ${place}. Leaves at ${time(next.departure)}.`
    : p.state === 'moving' ? `Next stop ${place} at ${time(next.arrival)}.`
    : `Arrived at ${place} at ${time(next.arrival)}.`;
  const alerts = [...new Set(legs.flatMap((l) => l.alerts ?? []).map((a) => a.headerText || a.descriptionText || '').filter(Boolean))];
  out.push(el('div', { class: 'body flush' },
    !dead && arrivalCard(stops),
    el('p', { class: 'now fixed' }, line, ' ', !dead && badge(delay)),
    pastLine(name, stops),
    el('div', { class: 'actions' },
      el('button', { class: 'main', onclick: startRide }, icon('M5 4l15 8-15 8z'), 'Ride along')),
    trainTools(),
    formView(stops),
    !dead && !form && slider(stops),
    !form && pastCard(name, stops),
    el('div', { class: 'inset' },
      detailError && el('p', { class: 'alert' }, detailError),
      ...alerts.map((a) => el('p', { class: 'alert' }, a)),
      el('ol', { class: 'stops', 'data-train': id }, ...stops.map((s, i) => stopRow(s, i, p, stops.length)), el('li', { class: 'marker', 'aria-hidden': 'true' })))));
  return out;
}

/** Shown to someone who opens a shared link: when the train gets to that person's stop. */
function arrivalCard(stops: Place[]): Child {
  if (view.type !== 'train' || !view.to) return null;
  const stop = stops[findStop(stops, { name: view.to }, stationName)];
  if (!stop?.arrival) return null;
  if (stop.cancelled) return el('p', { class: 'alert arrive' }, `${view.to} is cancelled on this journey.`);
  const minutes = Math.ceil((Date.parse(stop.arrival) - Date.now()) / 60_000);
  const wait = minutes > 90 ? `in ${Math.floor(minutes / 60)} h ${minutes % 60} min` : `in ${minutes} min`;
  const delay = stopDelay(stop, 'arrival');
  const late = delay === null ? 'no live data' : delay > 0 ? `${delay} min late` : 'on time';
  return el('div', { class: 'arrive' },
    el('span', {}, `${minutes > 0 ? 'Arrives' : 'Arrived'} at ${view.to}`),
    el('strong', {}, time(stop.arrival)),
    el('span', {}, [minutes > 0 && wait, late].filter(Boolean).join(', ')),
    track(stop) && el('small', {}, track(stop)));
}

/** How often this train has been late, at the shared stop or else at the end of the line. */
function findPast(name: string, stops: Place[]) {
  if (!pastData || view.type !== 'train') return null;
  const names = [...stops].reverse().map((s) => stationName(s.name));
  for (const stop of view.to ? [view.to, ...names] : names) {
    const past = pastAt(pastData, name, stop);
    if (past) return { stop, past };
  }
  return null;
}

/** The answer in one line near the top, where it is seen without scrolling. */
function pastLine(name: string, stops: Place[]): Child {
  if (!pastData) return null;
  const found = findPast(name, stops);
  if (!found) {
    const long = /^(ICE|IC|EC|ECE|RJX?|NJ|EN|FLX|TGV|THA|EST)\s*\d/.test(name);
    return el('p', { class: 'pastline none' }, long ? 'No past punctuality for this train yet.' : 'Past punctuality covers ICE, IC and other long-distance trains only.');
  }
  const { stop, past } = found;
  return el('button', { class: 'pastline', onclick: () => {
    if (innerWidth < 800) size = 'tall';
    form = null;
    render();
    document.querySelector('.past')?.scrollIntoView({ block: 'start', behavior: 'smooth' });
  } }, el('span', {}, el('b', {}, `Late ${past.share}% of the time`), ` at ${stop}`), icon('M9 6l6 6-6 6'));
}

function pastCard(name: string, stops: Place[]): Child {
  const found = findPast(name, stops);
  if (!found || !pastData) return null;
  const { stop: wanted, past } = found;
  const month = new Intl.DateTimeFormat('en-GB', { month: 'long', timeZone: 'UTC' });
  const from = month.format(Date.parse(pastData.from));
  const to = month.format(Date.parse(pastData.to));
  const part = (count: number, status: Status) => count > 0 && el('span', { class: status, style: `flex-grow:${count}` });
  const min = (n: number) => (n > 0 ? `${n} min late` : 'on time');
  return el('section', { class: 'past' },
    el('h2', {}, 'How punctual is it usually?'),
    el('p', {}, `At ${wanted}, on ${past.days} days ${from === to ? `in ${from}` : `from ${from} to ${to}`}.`),
    el('div', { class: 'bar', 'aria-hidden': 'true' }, part(past.ran - past.late, 'ontime'), part(past.late, 'late'), part(past.cancelled, 'verylate')),
    el('ul', {},
      el('li', {}, el('i', { class: 'ontime' }), `On time on ${past.ran - past.late} days`),
      el('li', {}, el('i', { class: 'late' }), `6 min late or more on ${past.late}`),
      past.cancelled > 0 && el('li', {}, el('i', { class: 'verylate' }), `Cancelled on ${past.cancelled}`)),
    el('p', {}, `Usually ${min(past.typical)}. One day in ten, ${past.bad} min or more.`),
    outdated(pastData, today()) && el('p', { class: 'note' }, 'These figures are from before the December timetable change. This train may run differently now.'));
}

function trainTools(): HTMLElement {
  const current = view as Extract<View, { type: 'train' }>;
  const item = (label: string, path: string, on: boolean, action: () => void) =>
    el('button', { 'aria-pressed': on, onclick: action }, icon(path), label);
  const toggle = (name: NonNullable<typeof form>) => () => {
    form = form === name ? null : name;
    if (!form && view.type === 'train') view = { ...view, guess: undefined };
    formFrom = formTo = '';
    formGuess = 5;
    if (form && innerWidth < 800) size = 'tall'; // Forms need the room on a phone.
    render();
    document.querySelector('.kit')?.scrollIntoView({ block: 'nearest' });
  };
  return el('div', { class: 'kit' },
    item(follow ? 'Following' : 'Follow', 'M12 3v3M12 18v3M3 12h3M18 12h3M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8z', follow, () => {
      follow = !follow;
      render();
      const at = pickedAt();
      if (follow && at) flyTo(at, Math.max(map.gl.getZoom(), 10));
    }),
    item('Share', 'M12 15V4M8 7.5L12 3.500l4 4M5 12v7h14v-7', form === 'share', toggle('share')),
    item('Connect', 'M4 7h9a4 4 0 0 1 4 4v6M13.500 13.500L17 17l3.500-3.500', false, () => open({ type: 'connect', a: { id: current.id, name: current.name } })),
    item('Log', 'M6 4h12v16l-6-3.500L6 20zM9.500 9h5', form === 'log', toggle('log')),
    item('Guess', 'M12 4a8 8 0 1 0 0 16 8 8 0 0 0 0-16zM12 8v4.500l3 2', form === 'guess', toggle('guess')));
}

function formView(stops: Place[]): Child {
  if (view.type !== 'train') return null;
  const { id, name, guess: friend } = view;
  const now = Date.now();
  const served = stops.filter((s) => !s.cancelled);
  const ahead = served.filter((s) => Date.parse(s.arrival ?? '') > now);
  const last = served[served.length - 1];
  if (!form && friend !== undefined && ahead.length && !guesses.some((g) => g.id === id)) form = 'guess';
  if (form === 'share') {
    return el('div', { class: 'form' },
      el('h2', {}, 'Where do you get off?'),
      el('p', { class: 'note' }, 'Friends see your arrival time, and it keeps updating.'),
      ...ahead.map((s) => el('button', { class: 'row', onclick: () => {
        const to = stationName(s.name);
        const delay = stopDelay(s, 'arrival');
        void share(name, hashOf({ type: 'train', id, name, to }), `I'm on ${name}, arriving at ${to} at ${time(s.arrival)}${delay && delay > 0 ? ` (${delay} min late)` : ''}. Follow along:`);
      } }, el('b', {}, stationName(s.name)), el('span'), el('span', { class: 'badge' }, time(s.arrival)))),
      el('button', { class: 'link', onclick: () => share(name, hashOf({ type: 'train', id, name })) }, 'Share the train without a stop'));
  }
  if (form === 'log') {
    const names = served.map((s) => stationName(s.name));
    formFrom ||= names[0];
    formTo ||= names[names.length - 1];
    const pick = (label: string, value: string, list: string[], set: (v: string) => void) =>
      el('label', {}, label, el('select', { onchange: (e: Event) => { set((e.target as HTMLSelectElement).value); (e.target as HTMLElement).blur(); render(); } },
        ...list.map((n) => el('option', { value: n, selected: n === value ? '' : null }, n))));
    const start = names.indexOf(formFrom);
    if (names.indexOf(formTo) <= start) formTo = names[names.length - 1];
    return el('div', { class: 'form' },
      el('h2', {}, 'Add to your logbook'),
      el('div', { class: 'pair' },
        pick('Got on at', formFrom, names.slice(0, -1), (v) => (formFrom = v)),
        pick('Got off at', formTo, names.slice(start + 1), (v) => (formTo = v))),
      el('button', { class: 'solid', onclick: () => {
        const from = stops.findIndex((s) => !s.cancelled && stationName(s.name) === formFrom);
        const to = stops.findIndex((s) => !s.cancelled && stationName(s.name) === formTo);
        const due = Date.parse(stops[to].arrival ?? '');
        log = [{ id, name, from: formFrom, to: formTo, due, km: tripKm(stops, trip!.path, from, to), delay: stopDelay(stops[to], 'arrival'), settled: due <= now },
          ...log.filter((e) => !(e.id === id && e.from === formFrom && e.to === formTo))];
        keep();
        form = null;
        size = 'half';
        render();
        toast('Trip added to your logbook.');
      } }, 'Add trip'));
  }
  if (form === 'guess') {
    const end = stationName(last.name);
    const mine = guesses.find((g) => g.id === id);
    if (mine) {
      return el('div', { class: 'form' },
        el('h2', {}, `Your guess: ${mine.guess ? `${mine.guess} min late` : 'on time'}`),
        el('p', { class: 'note' }, `${mine.friend !== undefined ? `Your friend says ${mine.friend} min. ` : ''}The result appears in your logbook after the train reaches ${mine.stop}.`),
        el('button', { class: 'solid', onclick: () => share(name, hashOf({ type: 'train', id, name, guess: mine.guess }), `I think ${name} will reach ${mine.stop} ${mine.guess} min late. What's your guess?`) }, 'Challenge a friend'));
    }
    if (!ahead.includes(last)) return el('div', { class: 'form' }, el('p', { class: 'note' }, 'This train has arrived, so guessing is closed.'));
    const step = (by: number) => () => { formGuess = Math.min(300, Math.max(0, formGuess + by)); render(); };
    return el('div', { class: 'form' },
      el('h2', {}, `How late will it reach ${end}?`),
      friend !== undefined && el('p', { class: 'note' }, `Your friend says ${friend} min. Can you get closer?`),
      el('div', { class: 'stepper' },
        el('button', { 'aria-label': '5 less', onclick: step(-5) }, '−5'), el('button', { 'aria-label': '1 less', onclick: step(-1) }, '−1'),
        el('output', {}, `${formGuess} min`),
        el('button', { 'aria-label': '1 more', onclick: step(1) }, '+1'), el('button', { 'aria-label': '5 more', onclick: step(5) }, '+5')),
      el('button', { class: 'solid', onclick: () => {
        guesses = [{ id, name, stop: end, due: Date.parse(last.arrival ?? ''), guess: formGuess, friend }, ...guesses].slice(0, 50);
        keep();
        render();
      } }, 'Lock in guess'));
  }
  return null;
}

// ---------------------------------------------------------------- what's that train?

function nearView(): Child[] {
  if (!me)
    return [
      head("What's that train?", 'See which train is about to pass you.'),
      el('div', { class: 'body' },
        el('button', { class: 'solid', onclick: locate }, 'Use my location'),
        el('p', { class: 'note' }, 'Your exact location stays on this device. The map area around it is sent to the map and train services.')),
    ];
  const now = Date.now();
  const list = passing(trains, me, now);
  const best = list[0];
  const when = (at: number) => (at - now < 30_000 ? 'now' : at - now < 90_000 ? 'in about 1 min' : `in about ${Math.round((at - now) / 60_000)} min`);
  const away = (d: number) => (d < 1 ? `${Math.max(1, Math.round(d * 10)) * 100} m` : `${d < 10 ? d.toFixed(1) : Math.round(d)} km`);
  const around = trains.map((t) => ({ t, d: km(me!, positionOf(t, now).at) })).filter((x) => x.d <= 25).sort((a, b) => a.d - b.d).slice(0, 10);
  return [
    head(best ? `Probably ${best.train.name}` : 'Nothing passing soon', best ? `to ${stationName(best.train.to.name)}, about ${away(best.km)} away ${when(best.at)}` : 'No train is due within 1.5 km of you before its next stop.'),
    el('div', { class: 'body' },
      best && el('div', {}, trainRow(best.train)),
      list.length > 1 && el('h2', {}, 'Passing after that'),
      el('div', {}, ...list.slice(1, 6).map((p) => trainRow(p.train, `about ${away(p.km)} away ${when(p.at)}`))),
      el('h2', {}, 'Near you'),
      around.length ? el('div', {}, ...around.map(({ t, d }) => trainRow(t, `about ${away(d)} away now`))) : el('p', { class: 'note' }, 'No trains within 25 km right now.'),
      el('p', { class: 'note' }, 'A best guess. Positions are estimated from stop times, so a train can pass a few minutes earlier or later.')),
  ];
}

// ---------------------------------------------------------------- connections

const VERDICTS: Record<Verdict, [string, Status]> = {
  safe: ['Safe', 'ontime'], tight: ['Tight', 'late'], missed: ['Missed', 'verylate'], cancelled: ['Cancelled', 'verylate'],
};

function connectView(): Child[] {
  const v = view as Extract<View, { type: 'connect' }>;
  if (!v.a) {
    const quick = saved.map((s) => s.type === 'train' && trains.find((t) => t.name === s.name)).filter((t): t is Train => !!t);
    return [
      head('Will you make it?', 'Check the time you have to change trains.'),
      el('div', { class: 'body' },
        el('button', { class: 'solid', onclick: () => $('query').focus() }, 'Find your first train'),
        el('p', { class: 'note' }, 'You can also tap it on the map.'),
        quick.length > 0 && el('h2', {}, 'Your saved trains'),
        el('div', {}, ...quick.map((t) => trainRow(t))),
        links.length > 0 && el('h2', {}, 'Checked today'),
        el('div', {}, ...links.map((l) => el('button', { class: 'row', onclick: () => open({ type: 'connect', a: l.a, stop: l.stop, b: l.b }) },
          el('b', {}, `${l.a.name} to ${l.b.name}`), el('span', {}, `at ${l.stop.name}`), el('span', { class: 'badge unknown' }, 'Check'))))),
    ];
  }
  const { a, stop, b } = v;
  const waiting = (title: string, sub: string) => [head(title, sub), el('div', { class: 'body' }, el('p', { class: 'now' }, detailError || 'Loading…'))];
  if (!change) return waiting(a.name, stop ? `at ${stop.name}` : 'Where do you change?');
  const now = Date.now();
  if (!stop) {
    const ahead = change.a.filter((s, i) => i > 0 && !s.cancelled && s.stopId && Date.parse(s.arrival ?? '') > now);
    return [
      head('Where do you change?', `From ${a.name}`),
      el('div', { class: 'body' },
        ...ahead.map((s) => el('button', { class: 'row', onclick: () => open({ type: 'connect', a, stop: { id: s.stopId!, name: stationName(s.name) } }) },
          el('b', {}, stationName(s.name)), el('span', {}, track(s)), el('span', { class: 'badge' }, time(s.arrival)))),
        !ahead.length && el('p', { class: 'now' }, 'This train has no more stops today.')),
    ];
  }
  const inAt = change.a[findStop(change.a, stop, stationName)];
  if (!b) {
    if (!board) return waiting('Which train next?', `at ${stop.name}`);
    const rows = board.rows.filter((r) => r.tripId !== a.id && trainName(r.displayName) !== a.name);
    return [
      head('Which train next?', `You reach ${stop.name} at ${time(inAt?.arrival)}`),
      el('div', { class: 'body' },
        !rows.length && el('p', { class: 'now' }, 'No trains found after you arrive.'),
        ...rows.map((r, i) => boardRow(r, i, false, () => open({ type: 'connect', a, stop, b: { id: r.tripId, name: trainName(r.displayName) } })))),
    ];
  }
  const outAt = change.b && change.b[findStop(change.b, { ...stop, lat: inAt?.lat, lon: inAt?.lon }, stationName)];
  if (!inAt?.arrival || !outAt?.departure) return waiting(`${a.name} to ${b.name}`, 'These two trains no longer meet here.');
  const { verdict, minutes } = connection(Date.parse(inAt.arrival), Date.parse(outAt.departure), !!(inAt.cancelled || outAt.cancelled));
  if (!links.some((l) => l.a.id === a.id && l.b.id === b.id)) {
    links = [{ a, stop, b, at: now }, ...links].slice(0, 8);
    keep();
  }
  const [word, tone] = VERDICTS[verdict];
  const unsure = [stopDelay(inAt, 'arrival') === null && a.name, stopDelay(outAt, 'departure') === null && b.name].filter(Boolean).join(' or ');
  const side = (t: Ref, s: Place, which: 'arrival' | 'departure') =>
    el('button', { class: 'row timed', onclick: () => open({ type: 'train', id: t.id, name: t.name }) },
      el('span', { class: 'time' }, time(s[which])),
      el('span', { class: 'place' }, el('b', {}, t.name), which === 'arrival' ? 'arrives' : 'leaves'),
      badge(stopDelay(s, which), s.cancelled), el('small', {}, track(s)));
  return [
    head(verdict === 'cancelled' ? 'Connection cancelled' : minutes < 0 ? `${-minutes} min too late` : `${minutes} min to change`, `at ${stop.name}`),
    el('div', { class: 'body' },
      detailError && el('p', { class: 'alert' }, detailError),
      el('p', { class: `verdict ${tone}` }, word),
      side(a, inAt, 'arrival'), side(b, outAt, 'departure'),
      el('div', { class: 'pair' },
        el('button', { class: verdict === 'safe' ? 'soft' : 'solid', onclick: () => open({ type: 'connect', a, stop }) }, 'Other trains'),
        el('button', { class: 'soft', onclick: () => share(`${a.name} to ${b.name}`, undefined, `${a.name} to ${b.name} at ${stop.name}: ${word.toLowerCase()}, ${minutes} min to change.`) }, 'Share')),
      el('p', { class: 'note' }, `${unsure ? `No live data for ${unsure}, so this uses the timetable. ` : ''}Under ${TIGHT} minutes counts as tight. Large stations can take longer.`)),
  ];
}

// ---------------------------------------------------------------- disruptions

const LEVELS: Record<Level, [string, string]> = { heavy: ['Heavy', 'verylate'], some: ['Some', 'late'], fine: ['Normal', 'ontime'] };

/** The highlighted mark: an exclamation point for trouble, a tick when all is well. */
const mark = (level: Level) => {
  const node = el('span', { class: `mark ${level}`, 'aria-hidden': 'true' });
  node.append(icon(level === 'fine' ? 'M7 12.500l3.500 3.500L17 9' : 'M12 6.500v7M12 17.300v.2'));
  return node;
};

function troubleView(): Child[] {
  const late = national.filter((t) => statusOf(t.delay) === 'verylate').sort((a, b) => b.delay! - a.delay!);
  const all = (pick: (r: HubReport) => StopTime[]) => once(reports.flatMap((r) => pick(r).map((row) => ({ row, hub: r.hub }))));
  const cancelled = all((r) => r.cancelled);
  const moved = all((r) => r.moved);
  const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
  const sum = late.length + cancelled.length;
  const worst = reports[0]?.level;
  const line = (row: StopTime, where: string, end: Child, extra?: Child) =>
    el('button', { class: 'row flagged', onclick: () => openTrain(row.tripId, trainName(row.displayName)) },
      el('b', {}, trainName(row.displayName)),
      el('span', {}, `${time(row.place.scheduledDeparture)} from ${where} to ${stationName(row.headsign || row.tripTo?.name || '')}`),
      end, extra ? el('small', {}, extra) : null);
  const more = (n: number) => n > 12 && el('p', { class: 'note' }, `And ${n - 12} more.`);
  const loading = !reports.length && !detailError;
  return [
    head(sum ? plural(sum, 'disruption', 'disruptions') : loading || !national.length ? 'Disruptions' : 'Running smoothly',
      [late.length && `${plural(late.length, 'long-distance train', 'long-distance trains')} 20 min late or more`, cancelled.length && `${cancelled.length} cancelled at big stations`].filter(Boolean).join(', ') || (loading ? 'Checking the big stations…' : 'No major problems found right now.')),
    el('div', { class: 'body' },
      worst === 'heavy' && el('div', { class: 'banner' }, mark('heavy'), el('p', {}, el('b', {}, 'Heavy disruption: '), reports.filter((r) => r.level === 'heavy').map((r) => r.hub.name).join(', '))),
      detailError && el('p', { class: 'alert' }, 'The big stations are not answering right now. Trying again soon.'),
      reports.length > 0 && el('h2', {}, 'By region'),
      el('div', {}, ...reports.map((r) => {
        const parts = [r.cancelled.length && `${r.cancelled.length} cancelled`, r.late.length && `${r.late.length} very late`, r.moved.length && plural(r.moved.length, 'platform change', 'platform changes')].filter(Boolean);
        return el('button', { class: 'row region', onclick: () => open({ type: 'station', id: r.id, name: r.hub.name }) },
          mark(r.level), el('b', {}, r.hub.region),
          el('span', { class: 'what' }, `${r.hub.name}: ${parts.length ? parts.join(', ') : 'no problems'}`),
          el('span', { class: `badge ${LEVELS[r.level][1]}` }, LEVELS[r.level][0]));
      })),
      cancelled.length > 0 && el('h2', {}, 'Cancelled'),
      el('div', {}, ...cancelled.slice(0, 12).map(({ row, hub }) => line(row, hub.name, badge(null, true)))),
      more(cancelled.length),
      late.length > 0 && el('h2', {}, 'Very late now'),
      el('div', {}, ...late.slice(0, 12).map((t) => trainRow(t))),
      more(late.length),
      moved.length > 0 && el('h2', {}, 'Changed platforms'),
      el('div', {}, ...moved.slice(0, 12).map(({ row, hub }) => line(row, hub.name, el('span', { class: 'badge' }, time(row.place.departure)), track(row.place)))),
      more(moved.length),
      reports.length > 0 && el('p', { class: 'note' }, `Checked ${clock.format(reportsAt)}, covering the next departures at ${reports.length} big stations.${reportsMissing ? ` ${plural(reportsMissing, 'station', 'stations')} did not answer.` : ''} Smaller stations are not included.`)),
  ];
}

// ---------------------------------------------------------------- logbook

function logView(): Child[] {
  const sum = totals(log);
  const day = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', timeZone: 'Europe/Berlin' });
  const stat = (value: number, label: string) => el('div', {}, el('dd', {}, value.toLocaleString('en-GB')), el('dt', {}, label));
  const drop = (label: string, action: () => void) =>
    el('button', { class: 'drop', 'aria-label': label, onclick: () => { action(); keep(); render(); } }, icon('M7 7l10 10M17 7L7 17'));
  const done = guesses.filter((g) => typeof g.actual === 'number');
  const score = done.reduce((n, g) => n + points(g.guess, g.actual!), 0);
  const result = (g: Guess) => {
    if (g.actual === undefined) return `You said ${g.guess} min. Result after ${clock.format(g.due)}.`;
    if (g.actual === null) return `You said ${g.guess} min. There was no live data to check it.`;
    const mine = Math.abs(g.guess - g.actual);
    const theirs = g.friend === undefined ? null : Math.abs(g.friend - g.actual);
    const beat = theirs === null ? '' : mine < theirs ? ' You beat your friend.' : mine > theirs ? ' Your friend was closer.' : ' A draw with your friend.';
    return `You said ${g.guess} min, it was ${g.actual}.${beat}`;
  };
  return [
    head('Logbook', log.length ? '' : 'Trips you have taken, kept on this device.'),
    el('div', { class: 'body' },
      log.length > 0 && el('dl', { class: 'stats' }, stat(sum.km, 'km travelled'), stat(sum.trips, sum.trips === 1 ? 'trip' : 'trips'), stat(sum.stations, 'stations'), stat(sum.lost, 'min lost to delays')),
      !log.length && el('p', {}, 'Open the train you are on and choose Log to add your first trip.'),
      el('ul', { class: 'entries' }, ...log.map((e) => el('li', {},
        el('b', {}, `${e.from} to ${e.to}`),
        el('span', {}, `${e.name}, ${day.format(e.due)}, ${e.km} km`),
        badge(e.delay), drop(`Remove ${e.from} to ${e.to}`, () => { log = log.filter((x) => x !== e); })))),
      el('h2', {}, done.length ? `Delay guesses: ${score} points` : 'Delay guesses'),
      !guesses.length && el('p', { class: 'note' }, 'Open a train and choose Guess to bet on its delay. Spot on is 10 points, within 2 minutes is 6, within 5 is 3.'),
      el('ul', { class: 'entries' }, ...guesses.map((g) => el('li', {},
        el('b', {}, `${g.name} to ${g.stop}`), el('span', {}, result(g)),
        el('span', { class: 'badge' }, typeof g.actual === 'number' ? `${points(g.guess, g.actual)} points` : ''),
        drop(`Remove guess for ${g.name}`, () => { guesses = guesses.filter((x) => x !== g); }))))),
  ];
}

function stopRow(s: Place, i: number, p: ReturnType<typeof progress>, count: number) {
  const passed = p.state === 'finished' || i < p.next;
  const isNext = i === p.next && p.state !== 'finished';
  const side = i === count - 1 || (isNext && p.state === 'moving') ? 'arrival' : 'departure';
  const actual = s[side] ?? s.arrival ?? s.departure;
  const planned = (side === 'arrival' ? s.scheduledArrival : s.scheduledDeparture) ?? actual;
  const delay = stopDelay(s, side);
  return el('li', { class: [passed && 'passed', isNext && 'next', s.cancelled && 'cancelled'].filter(Boolean).join(' ') },
    el('i'),
    el('button', { onclick: () => openStation(s) }, el('span', { class: 'place' }, stationName(s.name)), el('small', {}, s.cancelled ? 'Stop cancelled' : track(s))),
    el('div', { class: 'times' },
      el('span', { class: delay ? 'gone' : '' }, time(planned)),
      delay ? el('span', { class: `badge ${statusOf(delay)}` }, ` ${time(actual)}`) : null));
}

function boardRow(r: StopTime, i: number, arriving: boolean, action: () => void): HTMLElement {
  const s = r.place;
  const off = r.cancelled || r.tripCancelled;
  const where = arriving ? `from ${stationName(r.tripFrom?.name ?? '')}` : stationName(r.headsign || r.tripTo?.name || '');
  return el('button', { class: 'row timed', onclick: action },
    el('span', { class: `time${off ? ' gone' : ''}` }, flaps(`time${i}`, time(arriving ? s.scheduledArrival : s.scheduledDeparture), i * 90)),
    el('span', { class: 'place' }, el('b', {}, where), ` ${trainName(r.displayName)}`),
    badge(stopDelay(s, arriving ? 'arrival' : 'departure'), off),
    el('small', {}, track(s)));
}

function stationView(name: string): Child[] {
  const tab = (label: string, on: boolean) =>
    el('button', { 'aria-pressed': arrivals === on, onclick: () => { if (arrivals === on) return; arrivals = on; board = null; render(true); void loadDetail(); } }, label);
  const rows = board?.rows ?? [];
  return [
    head(name, ''),
    el('div', { class: 'tabs' }, tab('Departures', false), tab('Arrivals', true), el('button', { onclick: () => share(name) }, icon('M12 15V4M8 7.5L12 3.5l4 4M5 12v7h14v-7'), 'Share')),
    el('div', { class: 'body' },
      detailError && el('p', { class: 'now' }, detailError),
      !board && !detailError && el('p', { class: 'now' }, 'Loading trains…'),
      board && !rows.length && el('p', { class: 'now' }, 'No trains found for the next few hours.'),
      ...rows.map((r, i) => boardRow(r, i, board!.arrivals, () => openTrain(r.tripId, trainName(r.displayName))))),
  ];
}

function aboutView(): Child[] {
  const link = (href: string, text: string) => el('a', { href, target: '_blank', rel: 'noopener' }, text);
  return [
    head('About', ''),
    el('div', { class: 'body' },
      el('p', {}, APP_NAME + ' shows passenger trains in Germany from DB and other operators. It is an independent project and has no connection to Deutsche Bahn.'),
      el('p', { class: 'credit' }, 'Created by ', el('b', {}, CREATED_BY)),
      el('h2', {}, 'How to read the map'),
      el('p', {}, 'Each train is drawn on its track, front first. ',
        el('b', { class: 'ontime' }, 'Green'), ' is up to 5 minutes late. ',
        el('b', { class: 'late' }, 'Orange'), ' is 6 to 19. ',
        el('b', { class: 'verylate' }, 'Red'), ' is 20 or more. ',
        el('b', { class: 'unknown' }, 'Grey'), ' has no live data.'),
      el('p', { class: 'note' }, 'Positions are estimated from the latest stop times. They are not GPS. Check with the train company before you travel.'),
      el('h2', {}, 'Data'),
      el('p', {}, 'Timetables and live times come from ', link('https://transitous.org/', 'Transitous'), ', a volunteer service. See its ',
        link('https://transitous.org/sources/', 'data sources and licences'), '. The map is by ', link('https://openfreemap.org/', 'OpenFreeMap'), ' with ',
        link('https://www.openstreetmap.org/copyright', '© OpenStreetMap contributors'), '. Other map types use ', link('https://s2maps.eu', 'Sentinel-2 cloudless'), ' by EOX, ', link('https://www.openrailwaymap.org/', 'OpenRailwayMap'), ' and ', link('https://mapterhorn.com/', 'Mapterhorn'), '. The country outline is from Natural Earth. ', link('./licences.txt', 'Software licences'), '.'),
      el('p', {}, 'Past punctuality covers long-distance trains. It comes from the ', link('https://huggingface.co/datasets/piebro/deutsche-bahn-data', 'Deutsche Bahn Data archive'), ', built from DB’s open timetable data (', link('https://creativecommons.org/licenses/by/4.0/', 'CC BY 4.0'), ', Deutsche Bahn), and is summarised here. A train without a reported delay counts as on time.'),
      el('p', {}, 'If you find this useful, consider ', link('https://transitous.org/', 'supporting Transitous'), '.'),
      REPO && el('p', {}, 'See the ', link(REPO, 'source code'), ' or ', link(`${REPO}/issues`, 'report a problem or get in touch'), '.'),
      el('h2', {}, 'Privacy'),
      el('p', {}, 'There are no accounts, cookies or tracking. Your logbook, guesses and saved trains stay on this device. Your exact location stays on this device, but the map area you look at is sent to the map and train services.')),
  ];
}

function render(top = false) {
  if (document.activeElement instanceof HTMLSelectElement) return; // Never close an open list.
  if (scrubbing) return; // Never pull the slider out from under a finger.
  const sheet = $('sheet');
  const before = sheet.querySelector('.body')?.scrollTop ?? 0;
  const parts =
    ride && view.type === 'train' ? rideView(view.name)
    : view.type === 'train' ? trainView(view.id, view.name)
    : view.type === 'station' ? stationView(view.name)
    : view.type === 'about' ? aboutView()
    : view.type === 'near' ? nearView()
    : view.type === 'connect' ? connectView()
    : view.type === 'log' ? logView()
    : view.type === 'trouble' ? troubleView()
    : homeView();
  sheet.replaceChildren(...parts.filter((p): p is Node | string => !!p));
  sheet.classList.toggle('closed', size === 'closed' && !ride);
  sheet.dataset.size = ride ? 'ride' : size;
  const body = sheet.querySelector('.body');
  if (body) {
    if (!top) body.scrollTop = before;
  }
  placeMarker();
  drawTabs();
  document.title = view.type === 'train' || view.type === 'station' ? `${view.name} | ${APP_NAME}` : `${APP_NAME}: live trains in Germany`;
}

async function share(name: string, hash = location.hash, text?: string) {
  const url = new URL(hash, location.href).href;
  try {
    if (navigator.share) await navigator.share({ title: name, text, url });
    else {
      await navigator.clipboard.writeText(text ? `${text} ${url}` : url);
      toast('Link copied');
    }
  } catch (error) {
    if ((error as Error).name !== 'AbortError') toast('Could not share. Copy the link from the address bar.');
  }
}

// ---------------------------------------------------------------- search

let searchTimer = 0;
let searchRequest: AbortController | null = null;

function stationLabel(m: Match): string {
  const name = stationName(m.name);
  const area = m.areas?.find((a) => a.default)?.name;
  // Some feeds call Munich's main station just "Hauptbahnhof Süd".
  return area && !name.toLowerCase().includes(area.toLowerCase()) ? `${name}, ${area}` : name;
}

function showResults(text: string, stations: Match[] | null, failed = false) {
  const box = $('results');
  const key = (s: string) => s.toLowerCase().replace(/\s/g, '');
  const wanted = key(text);
  if (wanted.length < 2) { box.hidden = true; return; }
  const found = trains.filter((t) => key(t.name).includes(wanted))
    .sort((a, b) => key(a.name).length - key(b.name).length).slice(0, 5);
  const pick = (action: () => void) => () => { box.hidden = true; $<HTMLInputElement>('query').blur(); $<HTMLInputElement>('query').value = ''; action(); };
  const seen = new Set<string>();
  const places = (stations ?? []).filter((m) => {
    const rail = m.modes?.some((mode) => kindOf(mode));
    const label = stationLabel(m);
    if (!rail || (m.country && m.country !== 'DE') || seen.has(label)) return false;
    return !!seen.add(label);
  }).slice(0, 6);
  const none = !found.length && !places.length;
  box.replaceChildren(
    ...found.map((t) => el('button', { type: 'button', class: 'row', onclick: pick(() => openTrain(t.id, t.name)) }, el('b', {}, t.name), el('span', {}, `to ${stationName(t.to.name)}`), badge(t.delay))),
    ...places.map((m) => el('button', { type: 'button', class: 'row', onclick: pick(() => open({ type: 'station', id: m.id, name: stationLabel(m) })) }, el('b', {}, stationLabel(m)))),
    ...(none ? [el('p', { class: 'row note' }, failed ? 'Station search is not working right now.' : stations ? 'Nothing found. Regional trains appear in search once you zoom in on their area.' : 'Searching…')] : []),
  );
  box.hidden = false;
}

$('query').addEventListener('input', () => {
  const text = $<HTMLInputElement>('query').value.trim();
  clearTimeout(searchTimer);
  searchRequest?.abort();
  showResults(text, null);
  // "ICE 641" is a train. Do not ask the station service about it.
  if (text.length < 3 || /^(ICE|IC|EC|ECE|RJX?|NJ|FLX|RE|RB|S)\s*\d+$/i.test(text)) return text.length > 1 && showResults(text, []);
  searchTimer = window.setTimeout(async () => {
    const request = (searchRequest = new AbortController());
    try {
      const matches = await fetchStations(text, request.signal);
      if (request === searchRequest) showResults(text, matches);
    } catch {
      if (request === searchRequest && !request.signal.aborted) showResults(text, [], true);
    }
  }, 450);
});
$('search').addEventListener('submit', (event) => {
  event.preventDefault();
  $('results').querySelector<HTMLButtonElement>('button')?.click();
});
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') { closeMaps(); $('results').hidden = true; stopRide(); }
  if (event.key === '/' && document.activeElement !== $('query')) { event.preventDefault(); $('query').focus(); }
});
document.addEventListener('pointerdown', (event) => {
  if (!$('top').contains(event.target as Node)) $('results').hidden = true;
  if (!$('maps').contains(event.target as Node) && !$('tools').contains(event.target as Node)) closeMaps();
});

// ---------------------------------------------------------------- controls

function filterRow(): HTMLElement {
  const names: [Kind, string][] = [['long', 'ICE / IC'], ['regional', 'Regional'], ['suburban', 'S-Bahn']];
  return el('div', { class: 'filters', role: 'group', 'aria-label': 'Show trains' }, ...names.map(([kind, label]) =>
    el('button', { 'aria-pressed': shown[kind], onclick: () => {
      shown[kind] = !shown[kind];
      drawStations(); draw(); render();
      const needed = { long: 0, regional: 7, suburban: 8.5 }[kind];
      if (shown[kind] && map.gl.getZoom() < needed) toast(`Zoom in to see ${label === 'S-Bahn' ? label : 'regional trains'}.`);
    } }, label)));
}

const TABS: [View & { type: 'home' | 'near' | 'trouble' | 'connect' | 'log' }, string, string][] = [
  [{ type: 'home' }, 'Live', 'M12 3.200c4 0 6.300 3.300 6.800 8.300l.5 4.600a2.500 2.500 0 0 1-2.500 2.700H7.200a2.500 2.500 0 0 1-2.500-2.700l.5-4.600C5.700 6.500 8 3.200 12 3.200zM8.300 11.200c.4-3 1.700-4.700 3.700-4.700s3.300 1.700 3.700 4.700c-2.300.8-5.100.8-7.400 0zM7.800 15.400h1.700M14.500 15.400h1.700M8 21.200h8'],
  [{ type: 'near' }, 'Nearby', 'M12 21s-6.500-5.700-6.500-11a6.500 6.500 0 0 1 13 0c0 5.300-6.500 11-6.500 11zM12 7.500a2.500 2.500 0 1 0 0 5 2.500 2.500 0 0 0 0-5z'],
  [{ type: 'trouble' }, 'Disruptions', 'M12 4.200l8.300 14.600a.8.8 0 0 1-.7 1.200H4.400a.8.8 0 0 1-.7-1.200zM12 10v4.200M12 16.900v.1'],
  [{ type: 'connect' }, 'Connect', 'M4 7h9a4 4 0 0 1 4 4v6M13.500 13.500L17 17l3.500-3.500'],
  [{ type: 'log' }, 'Logbook', 'M6 4h12v16l-6-3.500L6 20zM9.500 9h5'],
];

function drawTabs() {
  const here = view.type === 'near' || view.type === 'trouble' || view.type === 'connect' || view.type === 'log' ? view.type : 'home';
  if (!$('tabs').children.length)
    $('tabs').append(...TABS.map(([to, label, path]) =>
      el('button', { 'data-tab': to.type, onclick: () => (to.type === 'near' ? openNear() : to.type === 'trouble' ? openTrouble() : open(to)) }, icon(path), el('span', {}, label))));
  const count = troubleCount(national, reports);
  const tab = $('tabs').querySelector<HTMLElement>('[data-tab=trouble]')!;
  let flag = tab.querySelector('.flag');
  if (count && !flag) tab.append((flag = el('i', { class: 'flag', 'aria-hidden': 'true' })));
  if (flag && !count) flag.remove();
  else if (flag) flag.textContent = count > 99 ? '99+' : String(count);
  tab.setAttribute('aria-label', count ? `Disruptions, ${count} now` : 'Disruptions');
  for (const tab of $('tabs').children) tab.setAttribute('aria-current', String((tab as HTMLElement).dataset.tab === here));
}

function showGermany() {
  map.gl.easeTo({ center: [10.4, 51.2], zoom: innerWidth < 800 ? 4.7 : 5.6, bearing: 0, offset: offset(), duration: matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 900 });
}

/** Disruptions are about the whole country, so the map shows all of it. */
function openTrouble() {
  open({ type: 'trouble' });
  showGermany();
}

/** Goes straight to the answer when the location is already known. */
function openNear() {
  open({ type: 'near' });
  if (me) flyTo(me, 11);
}

function tool(label: string, path: string, action: () => void) {
  const button = el('button', { 'aria-label': label, title: label, onclick: action });
  button.append(icon(path));
  return button;
}

function toggleDepth() {
  deep = !deep;
  store('depth', deep ? 'on' : 'off');
  depthButton.setAttribute('aria-pressed', String(deep));
  map.setDepth(deep);
  const turn = matchMedia('(hover: hover)').matches ? 'Right-click and drag to turn the map.' : 'Turn and tilt the map with two fingers.';
  if (deep) toast(map.gl.getZoom() < 9 ? `Zoom in for hills and buildings. ${turn}` : turn);
}
const depthButton = el('button', { class: 'depth', 'aria-label': '3D map', title: '3D map', 'aria-pressed': deep, onclick: toggleDepth }, '3D');

const MAP_NAMES: Record<MapKind, string> = { simple: 'Simple', satellite: 'Satellite', railway: 'Railway', terrain: 'Terrain', streets: 'Streets' };

function closeMaps() {
  if ($('maps').hidden) return;
  $('maps').hidden = true;
  $('tools').querySelector('[aria-haspopup]')?.setAttribute('aria-expanded', 'false');
}

/** The map type menu. Each choice shows a small picture of itself. */
function toggleMaps() {
  if (!$('maps').hidden) return closeMaps();
  $('maps').replaceChildren(el('h2', {}, 'Map type'), el('div', { role: 'radiogroup', 'aria-label': 'Map type' }, ...MAPS.map((kind) =>
    el('button', { role: 'radio', 'aria-checked': kind === mapKind, onclick: () => {
      mapKind = kind;
      store('map', kind);
      document.documentElement.dataset.map = kind;
      closeMaps();
      void map.setLook(theme, kind);
      if (kind === 'terrain' && map.gl.getZoom() < 7) toast('Zoom in on the hills to see them best.');
    } }, el('i', { class: `thumb ${kind}`, 'aria-hidden': 'true' }), MAP_NAMES[kind]))));
  $('maps').hidden = false;
  $('tools').querySelector('[aria-haspopup]')?.setAttribute('aria-expanded', 'true');
  $('maps').querySelector<HTMLElement>('[aria-checked=true]')?.focus();
}

function locate() {
  if (!navigator.geolocation) return toast('This browser cannot share your location.');
  navigator.geolocation.getCurrentPosition(
    ({ coords }) => {
      me = [coords.longitude, coords.latitude];
      map.setMe(me);
      applyTheme();
      openNear();
    },
    () => toast('Location is off. Allow it in your browser to see trains near you.'),
    { timeout: 10000, maximumAge: 60000 },
  );
}

$('tools').append(
  tool('Map type', 'M12 3.500l9 5-9 5-9-5zM3.500 12.500l8.500 4.700 8.500-4.700M3.500 16.500l8.500 4.700 8.500-4.700', toggleMaps),
  depthButton,
  tool('Trains near me', 'M12 2v4M12 18v4M2 12h4M18 12h4M12 7a5 5 0 1 0 0 10 5 5 0 0 0 0-10z', locate),
  tool('Show all of Germany', 'M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5', () => { follow = false; if (view.type === 'train') render(); showGermany(); }),
);
$('menu').append(
  tool('Switch day and night', '', () => {
    mode = mode === 'auto' ? (theme === 'dark' ? 'light' : 'dark') : mode === themeNowAuto() ? 'auto' : themeNowAuto();
    store('theme', mode);
    toast(mode === 'auto' ? 'Day and night follow the sun.' : mode === 'dark' ? 'Always night.' : 'Always day.');
    applyTheme();
  }),
  tool('About', 'M12 11v6M12 7h.01M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z', () => open({ type: 'about' })),
);

const themeNowAuto = (): Theme => (isDay(me ?? [10.4, 51.2], Date.now()) ? 'light' : 'dark');

function applyTheme() {
  const wanted = themeNow();
  $('menu').firstElementChild?.replaceChildren(icon(mode === 'auto' ? 'M12 4a8 8 0 1 0 0 16zM12 4a8 8 0 0 1 0 16' : mode === 'dark' ? 'M20 14.500A8.500 8.500 0 1 1 9.500 4a7 7 0 0 0 10.500 10.500z' : 'M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8zM12 2.500v2M12 19.500v2M2.500 12h2M19.500 12h2M5.300 5.300l1.400 1.400M17.300 17.300l1.400 1.400M5.300 18.700l1.400-1.400M17.300 6.700l1.400-1.400'));
  if (wanted === theme) return;
  theme = wanted;
  document.documentElement.dataset.theme = theme;
  tintBrowser();
  void map.setLook(theme, mapKind);
}

/** Matches the phone's status bar to the panels. */
function tintBrowser() {
  document.querySelector('meta[name=theme-color]')?.setAttribute('content', getComputedStyle(document.documentElement).getPropertyValue('--panel').trim());
}

$('tools').firstElementChild!.setAttribute('aria-haspopup', 'dialog');
$('tools').firstElementChild!.setAttribute('aria-expanded', 'false');
applyTheme();
$('brand').append(logo(APP_NAME));
$('brand').addEventListener('click', (event) => { event.preventDefault(); open({ type: 'home' }); });

// Map buttons and credits sit on top of the panel, so they follow its height as it moves.
new ResizeObserver(() => document.documentElement.style.setProperty('--sheet', `${$('sheet').offsetHeight}px`)).observe($('sheet'));

// ---------------------------------------------------------------- start

tintBrowser();

// On wide screens the panel covers the left, so the map starts further west to keep Germany in view.
map = await TrainMap.create(theme, mapKind, { center: innerWidth < 800 ? [10.4, 49.6] : [7.4, 51.2], zoom: innerWidth < 800 ? 4.7 : 5.6 });
render();
if (deep) map.setDepth(true);

map.gl.on('style.load', () => { drawStations(); draw(); });
map.gl.on('moveend', moved);
let lastZoom = 0;
map.gl.on('zoom', () => {
  // Trains keep their size on screen, so their length on the ground changes with zoom.
  if (performance.now() - lastZoom < 90) return;
  lastZoom = performance.now();
  draw();
});
map.gl.on('dragstart', () => {
  if (follow) { follow = false; render(); }
});
map.gl.on('click', (event) => {
  const hit = map.hit(event.point);
  if (hit?.train) {
    const train = trains.find((t) => t.id === hit.train);
    if (train && train.id !== selected()) openTrain(train.id, train.name);
  } else if (hit?.station) open({ type: 'station', ...hit.station });
});
map.gl.on('mousemove', (event) => {
  const hit = map.hit(event.point);
  map.gl.getCanvas().style.cursor = hit ? 'pointer' : '';
  const train = hit?.train ? trains.find((t) => t.id === hit.train) : undefined;
  const peek = $('peek');
  peek.hidden = !hit || !matchMedia('(hover: hover)').matches;
  if (peek.hidden) return;
  peek.replaceChildren(...(train
    ? [el('b', {}, train.name), el('span', {}, `Next stop ${stationName(train.to.name)}`), badge(train.delay)]
    : [el('b', {}, hit!.station?.name ?? '')]));
  peek.style.left = `${Math.min(event.point.x + 16, innerWidth - 250)}px`;
  peek.style.top = `${Math.min(event.point.y + 16, innerHeight - 90)}px`;
});
map.gl.getCanvas().addEventListener('mouseleave', () => { $('peek').hidden = true; });
map.gl.getCanvas().addEventListener('pointerdown', stopRide);

// Pull the panel up or down on phones.
let pull: { y: number; height: number; moved: boolean } | null = null;
$('sheet').addEventListener('pointerdown', (event) => {
  const target = event.target as HTMLElement;
  if (innerWidth >= 800 || ride || !target.closest('.head') || target.closest('button')) return;
  pull = { y: event.clientY, height: $('sheet').offsetHeight, moved: false };
  $('sheet').setPointerCapture(event.pointerId);
});
$('sheet').addEventListener('pointermove', (event) => {
  if (!pull) return;
  if (Math.abs(event.clientY - pull.y) > 6) pull.moved = true;
  if (!pull.moved) return;
  $('sheet').classList.remove('closed');
  $('sheet').classList.add('pulling');
  $('sheet').style.height = `${Math.min(innerHeight * 0.88, Math.max(80, pull.height + pull.y - event.clientY))}px`;
});
const release = () => {
  if (!pull) return;
  const share = $('sheet').offsetHeight / innerHeight;
  if (pull.moved) size = share < 0.28 ? 'closed' : share < 0.66 ? 'half' : 'tall';
  else size = size === 'closed' ? 'half' : size === 'half' ? 'tall' : 'half';
  pull = null;
  $('sheet').classList.remove('pulling');
  $('sheet').style.height = '';
  render();
};
$('sheet').addEventListener('pointerup', release);
$('sheet').addEventListener('pointercancel', release);

addEventListener('popstate', () => open(fromHash(), false));
addEventListener('resize', () => render());
document.addEventListener('visibilitychange', () => {
  if (document.hidden) return;
  if (Date.now() - updated > REFRESH) void loadTrains();
  void loadDetail();
});

void loadTrains();
const start = fromHash();
if (start.type !== 'home') open(start, false);

// Smooth movement close up, once a second when a pixel is worth a kilometre.
(function loop() {
  if (!document.hidden) draw();
  const zoom = map.gl.getZoom();
  window.setTimeout(loop, ride ? 66 : zoom >= 12 ? 100 : zoom >= 10 ? 250 : 1000);
})();
setInterval(() => {
  // A train that has reached its stop moves on to its next stretch without waiting for new data.
  const now = Date.now();
  if (!document.hidden && trains.some((t) => t.arr < now)) rebuild(now);
}, 5000);
setInterval(() => {
  applyTheme();
  if (view.type !== 'home' && view.type !== 'about' && view.type !== 'near') void loadDetail();
}, REFRESH);
setInterval(() => { if (view.type === 'near' && me && !document.hidden) render(); }, 10_000);
