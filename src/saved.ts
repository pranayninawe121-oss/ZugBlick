// Keeps the last answers from the live service on this device, for when there is no signal.
import { ApiError } from './api.ts';

const BOX = 'zugblick-data';
const LIMIT = 30;
const address = (key: string) => `./saved/${encodeURIComponent(key)}`;

export async function saveData(key: string, data: unknown): Promise<void> {
  try {
    const box = await caches.open(BOX);
    await box.delete(address(key)); // Adding it again moves it to the end, so the oldest stay first.
    await box.put(address(key), new Response(JSON.stringify({ at: Date.now(), data })));
    const all = await box.keys();
    for (const old of all.slice(0, Math.max(0, all.length - LIMIT))) await box.delete(old);
  } catch { /* Private windows and full disks: the app works without it. */ }
}

export async function loadData<T>(key: string): Promise<{ at: number; data: T } | null> {
  try {
    const hit = await (await caches.open(BOX)).match(address(key));
    return hit ? ((await hit.json()) as { at: number; data: T }) : null;
  } catch {
    return null;
  }
}

/** Asks the live service, and falls back on its last answer. `old` is when that was, or null when fresh. */
export async function withSaved<T>(key: string, ask: () => Promise<T>, signal: AbortSignal): Promise<{ data: T; old: number | null }> {
  try {
    const data = await ask();
    void saveData(key, data);
    return { data, old: null };
  } catch (error) {
    if (signal.aborted || (error instanceof ApiError && error.status === 404)) throw error;
    const kept = await loadData<T>(key);
    if (!kept) throw error;
    return { data: kept.data, old: kept.at };
  }
}
