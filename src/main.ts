import 'maplibre-gl/dist/maplibre-gl.css';
import '@fontsource-variable/archivo/wdth.css';
import './style.css';
import { ApiError, fetchBoard, fetchSegments, fetchStations, fetchTrip, type Match } from './api.ts';
import { flaps } from './flaps.ts';
import outline from './germany.json';
import { TrainMap, type Theme } from './map.ts';
import { APP_CARS, APP_NAME } from './name.ts';
import { trainLogo } from './train.ts';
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

function store(key: string, value?: string): string | null {
  try {
    if (value !== undefined) localStorage.setItem(key, value);
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------- state

type View =
  | { type: 'home' }
  | { type: 'about' }
  | { type: 'train'; id: string; name: string }
  | { type: 'station'; id: string; name: string };

let map: TrainMap;
let trains: Train[] = [];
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
let loaded: { box: Box; zoom: number } | null = null;
let updated = 0;
let mapRequest: AbortController | null = null;
let detailRequest: AbortController | null = null;
let failures = 0;
let mapTimer = 0;
const shown: Record<Kind, boolean> = { long: true, regional: true, suburban: true };
let theme: Theme = (store('theme') as Theme | null) ?? (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
document.documentElement.dataset.theme = theme;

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
  toastTimer = window.setTimeout(() => (node.hidden = true), 5000);
}

// ---------------------------------------------------------------- loading

function viewBox(): Box {
  const b = map.gl.getBounds();
  return { west: b.getWest(), south: b.getSouth(), east: b.getEast(), north: b.getNorth() };
}

function rebuild(now: number) {
  const land = outline as number[][][];
  trains = buildTrains(segments.list, segments.precision, now).filter((t) =>
    [positionOf(t, now).at, [t.from.lon, t.from.lat] as LngLat, [t.to.lon, t.to.lat] as LngLat].some((p) => inside(p, land)),
  );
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
    drawStations();
    draw();
    if (view.type === 'home') render();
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
  innerWidth >= 800 ? [210, 0] : [0, -(size === 'closed' ? 40 : Math.min(innerHeight * 0.3, $('sheet').offsetHeight / 2 - 45))];

function flyTo(center: LngLat, zoom: number) {
  const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
  map.gl.easeTo({ center, zoom, offset: offset(), duration: calm ? 0 : 900 });
}

// ---------------------------------------------------------------- ride along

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
  map.gl.easeTo({ center: positionOf(train, now).at, zoom: 15, pitch: flat ? 0 : 62, bearing: ride.bearing, offset: [0, innerHeight * 0.1], duration: flat ? 0 : 1800 });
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
  map.gl.jumpTo({ center: positionOf(train, now).at, bearing: ride.bearing, padding: { top: innerHeight * 0.2, bottom: 0, left: 0, right: 0 } });
  if (now - ride.checked > 2500) {
    ride.checked = now;
    checkView();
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
  map.gl.easeTo({ pitch: 0, bearing: 0, zoom: 12, duration: 900 });
}

// ---------------------------------------------------------------- navigation

function open(next: View, push = true) {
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
  map.setGhost(null);
  if (size === 'closed') size = 'half';
  map.setRoute([], []);
  if (push) {
    const hash =
      next.type === 'train' || next.type === 'station'
        ? '#' + new URLSearchParams({ [next.type]: next.id, name: next.name })
        : next.type === 'about' ? '#about' : '#';
    history.pushState(null, '', hash);
  }
  render(true);
  draw();
  if (next.type === 'train' || next.type === 'station') void loadDetail(true);
}

function fromHash(): View {
  if (location.hash === '#about') return { type: 'about' };
  const params = new URLSearchParams(location.hash.slice(1));
  const name = params.get('name') ?? '';
  const train = params.get('train');
  const station = params.get('station');
  if (train) return { type: 'train', id: train, name: name || 'Train' };
  if (station) return { type: 'station', id: station, name: name || 'Station' };
  return { type: 'home' };
}

const openTrain = (id: string, name: string) => open({ type: 'train', id, name });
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
    view.type !== 'home' && !ride && el('button', { 'aria-label': 'Close', onclick: () => open({ type: 'home' }) }, icon('M6 6l12 12M18 6L6 18')));

function saveButton(): HTMLElement | null {
  const s = savable();
  if (!s || ride) return null;
  const on = isSaved(s);
  return el('button', { class: on ? 'saved' : '', 'aria-label': on ? 'Remove from saved' : 'Save', 'aria-pressed': on, onclick: () => toggleSaved(s) },
    icon('M12 3.5l2.6 5.3 5.9.9-4.2 4.1 1 5.8-5.3-2.7-5.3 2.7 1-5.8-4.2-4.1 5.9-.9z'));
}

const track = (p: Place): Child => {
  if (!p.track) return null;
  const clean = (t: string) => t.replace(/^(Gl\.|Gleis)\s*/i, '');
  const changed = p.scheduledTrack && clean(p.scheduledTrack) !== clean(p.track);
  return changed
    ? el('span', { class: 'moved' }, `Platform ${clean(p.track)}, not ${clean(p.scheduledTrack!)}`)
    : `Platform ${clean(p.track)}`;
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
  const now = Date.now();
  const near = me
    ? list.map((t) => ({ t, d: km(me!, positionOf(t, now).at) })).filter((x) => x.d <= 25).sort((a, b) => a.d - b.d).slice(0, 8)
    : null;
  return [
    head(title, sub),
    el('div', { class: 'body' },
      all.length > 0 && delayBar(all),
      saved.length > 0 && el('h2', {}, 'Saved'),
      saved.length > 0 && el('div', {}, ...saved.map(savedRow)),
      near && el('h2', {}, 'Near you'),
      near && (near.length
        ? el('div', {}, ...near.map(({ t, d }) => trainRow(t, `about ${d < 10 ? d.toFixed(1) : Math.round(d)} km away`)))
        : el('p', { class: 'note' }, 'No trains within 25 km right now.')),
      worst.length > 0 && el('h2', {}, 'Most delayed now'),
      el('div', {}, ...worst.map((t) => trainRow(t))),
      updated > 0 && map.gl.getZoom() < 7 &&
        el('p', { class: 'note' }, 'This view shows long-distance trains. Zoom in for regional trains and S-Bahn.'),
      updated > 0 && el('p', { class: 'note' }, `Updated ${clock.format(updated)}. Positions are estimated from stop times, not GPS.`)),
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
  if (running) return trainRow(running);
  return el('button', { class: 'row', onclick: () => toast(map.gl.getZoom() < 7 ? `${s.name} is not running right now.` : 'Show all of Germany to look for this train.') }, el('b', {}, s.name), el('span'), el('span', { class: 'badge unknown' }, 'Not on the map'));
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
    el('div', { class: 'ride' }, el('p', { class: 'rideline' }, rideText(Date.now())), el('button', { onclick: stopRide }, 'Leave ride')),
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
  out.push(
    el('p', { class: 'now fixed' }, line, ' ', !dead && badge(delay)),
    el('div', { class: 'actions' },
      el('button', { class: 'main', onclick: startRide }, icon('M5 4l15 8-15 8z'), 'Ride along'),
      el('button', { 'aria-pressed': follow, onclick: () => { follow = !follow; render(); const at = pickedAt(); if (follow && at) flyTo(at, Math.max(map.gl.getZoom(), 10)); } }, icon('M12 3v3M12 18v3M3 12h3M18 12h3M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8z'), follow ? 'Following' : 'Follow'),
      el('button', { onclick: () => share(name) }, icon('M12 15V4M8 7.5L12 3.5l4 4M5 12v7h14v-7'), 'Share')),
    !dead && slider(stops),
    el('div', { class: 'body' },
      detailError && el('p', { class: 'alert' }, detailError),
      ...alerts.map((a) => el('p', { class: 'alert' }, a)),
      el('ol', { class: 'stops', 'data-train': id }, ...stops.map((s, i) => stopRow(s, i, p, stops.length)), el('li', { class: 'marker', 'aria-hidden': 'true' }))));
  return out;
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
      ...rows.map((r, i) => {
        const s = r.place;
        const planned = board!.arrivals ? s.scheduledArrival : s.scheduledDeparture;
        const off = r.cancelled || r.tripCancelled;
        const where = board!.arrivals ? `from ${stationName(r.tripFrom?.name ?? '')}` : stationName(r.headsign || r.tripTo?.name || '');
        return el('button', { class: 'row timed', onclick: () => openTrain(r.tripId, trainName(r.displayName)) },
          el('span', { class: `time${off ? ' gone' : ''}` }, flaps(`time${i}`, time(planned), i * 90)),
          el('span', { class: 'place' }, el('b', {}, where), ` ${trainName(r.displayName)}`),
          badge(stopDelay(s, board!.arrivals ? 'arrival' : 'departure'), off),
          el('small', {}, track(s)));
      })),
  ];
}

function aboutView(): Child[] {
  const link = (href: string, text: string) => el('a', { href, target: '_blank', rel: 'noopener' }, text);
  return [
    head('About', ''),
    el('div', { class: 'body' },
      el('p', {}, APP_NAME + ' shows passenger trains in Germany from DB and other operators. It is an independent project and has no connection to Deutsche Bahn.'),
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
        link('https://www.openstreetmap.org/copyright', '© OpenStreetMap contributors'), '. The country outline is from Natural Earth. ', link('./licences.txt', 'Software licences'), '.'),
      el('p', {}, 'If you find this useful, consider ', link('https://transitous.org/', 'supporting Transitous'), '.'),
      REPO && el('p', {}, 'See the ', link(REPO, 'source code'), ' or ', link(`${REPO}/issues`, 'report a problem or get in touch'), '.'),
      el('h2', {}, 'Privacy'),
      el('p', {}, 'There are no accounts, cookies or tracking. Your location stays on this device, but the map area you look at is sent to the map and train services.')),
  ];
}

function render(top = false) {
  if (scrubbing) return; // Never pull the slider out from under a finger.
  const sheet = $('sheet');
  const before = sheet.querySelector('.body')?.scrollTop ?? 0;
  const parts =
    ride && view.type === 'train' ? rideView(view.name)
    : view.type === 'train' ? trainView(view.id, view.name)
    : view.type === 'station' ? stationView(view.name)
    : view.type === 'about' ? aboutView()
    : homeView();
  sheet.replaceChildren(...parts.filter((p): p is Node | string => !!p));
  sheet.classList.toggle('closed', size === 'closed' && !ride);
  sheet.dataset.size = ride ? 'ride' : size;
  const body = sheet.querySelector('.body');
  if (body) {
    const next = body.querySelector<HTMLElement>('.stops .next');
    if (!top) body.scrollTop = before;
    else if (next && !body.querySelector('.alert')) body.scrollTop = next.getBoundingClientRect().top - body.getBoundingClientRect().top - 70;
  }
  placeMarker();
  document.title = view.type === 'train' || view.type === 'station' ? `${view.name} | ${APP_NAME}` : `${APP_NAME}: live trains in Germany`;
}

async function share(name: string) {
  try {
    if (navigator.share) await navigator.share({ title: name, url: location.href });
    else {
      await navigator.clipboard.writeText(location.href);
      toast('Link copied');
    }
  } catch (error) {
    if ((error as Error).name !== 'AbortError') toast('Copy the link from the address bar.');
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
  if (event.key === 'Escape') { $('results').hidden = true; stopRide(); }
  if (event.key === '/' && document.activeElement !== $('query')) { event.preventDefault(); $('query').focus(); }
});
document.addEventListener('pointerdown', (event) => {
  if (!$('top').contains(event.target as Node)) $('results').hidden = true;
});

// ---------------------------------------------------------------- controls

function drawFilters() {
  const names: [Kind, string][] = [['long', 'ICE / IC'], ['regional', 'Regional'], ['suburban', 'S-Bahn']];
  $('filters').replaceChildren(...names.map(([kind, label]) =>
    el('button', { 'aria-pressed': shown[kind], onclick: () => {
      shown[kind] = !shown[kind];
      drawFilters(); drawStations(); draw();
      if (view.type === 'home') render();
      const needed = { long: 0, regional: 7, suburban: 8.5 }[kind];
      if (shown[kind] && map.gl.getZoom() < needed) toast(`Zoom in to see ${label === 'S-Bahn' ? label : 'regional trains'}.`);
    } }, label)));
}

function tool(label: string, path: string, action: () => void) {
  const button = el('button', { 'aria-label': label, title: label, onclick: action });
  button.append(icon(path));
  return button;
}

function locate() {
  if (!navigator.geolocation) return toast('This browser cannot share your location.');
  navigator.geolocation.getCurrentPosition(
    ({ coords }) => {
      me = [coords.longitude, coords.latitude];
      open({ type: 'home' });
      flyTo(me, 10);
    },
    () => toast('Location is off. Allow it in your browser to see trains near you.'),
    { timeout: 10000, maximumAge: 60000 },
  );
}

$('tools').append(
  tool('Trains near me', 'M12 2v4M12 18v4M2 12h4M18 12h4M12 7a5 5 0 1 0 0 10 5 5 0 0 0 0-10z', locate),
  tool('Show all of Germany', 'M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5', () => { follow = false; if (view.type === 'train') render(); flyTo([10.4, 51.2], innerWidth < 800 ? 4.7 : 5.6); }),
);
$('menu').append(
  tool('Switch light and dark', 'M20 14.5A8.5 8.5 0 1 1 9.5 4a7 7 0 0 0 10.5 10.5z', () => {
    theme = theme === 'dark' ? 'light' : 'dark';
    store('theme', theme);
    document.documentElement.dataset.theme = theme;
    tintBrowser();
    void map.setTheme(theme);
  }),
  tool('About', 'M12 11v6M12 7h.01M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z', () => open({ type: 'about' })),
);

/** Matches the phone's status bar to the panels. */
function tintBrowser() {
  document.querySelector('meta[name=theme-color]')?.setAttribute('content', getComputedStyle(document.documentElement).getPropertyValue('--panel').trim());
}

$('brand').append(trainLogo(APP_CARS));
$('brand').addEventListener('click', (event) => { event.preventDefault(); open({ type: 'home' }); });

// Map buttons and credits sit on top of the panel, so they follow its height as it moves.
new ResizeObserver(() => document.documentElement.style.setProperty('--sheet', `${$('sheet').offsetHeight}px`)).observe($('sheet'));

// ---------------------------------------------------------------- start

tintBrowser();

// On wide screens the panel covers the left, so the map starts further west to keep Germany in view.
map = await TrainMap.create(theme, { center: innerWidth < 800 ? [10.4, 49.6] : [7.4, 51.2], zoom: innerWidth < 800 ? 4.7 : 5.6 });
drawFilters();
render();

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
setInterval(() => { if (view.type === 'train' || view.type === 'station') void loadDetail(); }, REFRESH);
