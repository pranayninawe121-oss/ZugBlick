// Checks train paths against the tracks away from the main thread, so the map never stutters.
import { findFixes, prepare, type Fix, type Nets, type Rails } from './rails.ts';
import type { LngLat } from './model.ts';

export interface RailsTask { rails?: Rails; paths: LngLat[][]; known: Fix[] }
let nets: Nets | null = null;
self.onmessage = ({ data }: MessageEvent<RailsTask>) => {
  if (data.rails) nets = prepare(data.rails);
  self.postMessage(nets ? findFixes(data.paths, nets, data.known) : []);
};
