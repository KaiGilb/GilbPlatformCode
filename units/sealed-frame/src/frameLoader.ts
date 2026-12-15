import { FRAMES } from "virtual:fileview-frames";

/** The viewer's code and extra files, as bytes the app hands to the frame (the frame itself can fetch nothing). */
export type LoadedFrame = { js: ArrayBuffer; assets: Record<string, ArrayBuffer> };

/** The served file is not the one this build names: the app was updated since this page loaded. */
export class FrameStaleError extends Error {
  constructor() {
    super("The app has been updated. Reload the page.");
  }
}

async function sha256Hex(bytes: ArrayBuffer): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

async function fetchChecked(url: string, sha256: string | null): Promise<ArrayBuffer> {
  // Same origin, no cookies: these are public files, and the request carries nothing of the person's.
  const res = await fetch(url, { credentials: "omit" });
  // After a ship the server answers an old file name with index.html and status 200, so the status alone proves nothing.
  if (!res.ok) {
    if (sha256) throw new FrameStaleError();
    throw new Error(`viewer file answered ${res.status}`);
  }
  const bytes = await res.arrayBuffer();
  if (sha256 && (await sha256Hex(bytes)) !== sha256) throw new FrameStaleError();
  return bytes;
}

/** A viewer's files are fetched together, this many at once at most. */
export const FETCH_PARALLEL = 6;

/** Every item through `work`, at most `limit` at once; the results in the items' order. The first failure is the one thrown, after the ones started have finished. */
async function mapLimited<T, R>(items: T[], limit: number, work: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  let failure: { error: unknown } | null = null;
  const lane = async () => {
    while (next < items.length && !failure) {
      const i = next++;
      try {
        out[i] = await work(items[i]!);
      } catch (error) {
        failure ??= { error };
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, lane));
  if (failure) throw (failure as { error: unknown }).error;
  return out;
}

const kept = new Map<string, Promise<LoadedFrame>>();

/** Fetch a viewer once per session; later opens reuse the bytes. A failed load is not kept. */
export function loadFrame(viewer: string): Promise<LoadedFrame> {
  const known = kept.get(viewer);
  if (known) return known;
  const entry = FRAMES[viewer];
  const made = (async () => {
    if (!entry) throw new Error(`no viewer named ${viewer}`);
    // The code and the viewer's other files (a PDF's workers and wasm, say) are asked for together, not one after the other.
    const wanted: Array<[string | null, { url: string; sha256: string | null }]> = [[null, entry.js], ...Object.entries(entry.assets)];
    const got = await mapLimited(wanted, FETCH_PARALLEL, ([, f]) => fetchChecked(f.url, f.sha256));
    const assets: Record<string, ArrayBuffer> = {};
    wanted.forEach(([name], i) => {
      if (name !== null) assets[name] = got[i]!;
    });
    return { js: got[0]!, assets };
  })();
  kept.set(viewer, made);
  made.catch(() => kept.delete(viewer));
  return made;
}

/** A transferable copy: the kept bytes stay whole for the next open. */
export function copyLoaded(l: LoadedFrame): LoadedFrame {
  return { js: l.js.slice(0), assets: Object.fromEntries(Object.entries(l.assets).map(([k, v]) => [k, v.slice(0)])) };
}

type LazyIndex = Record<string, { url: string; sha256: string | null }>;
const lazyIndexes = new Map<string, Promise<LazyIndex | null>>();
const lazyFiles = new Map<string, Promise<ArrayBuffer>>();

function lazyIndex(viewer: string): Promise<LazyIndex | null> {
  const known = lazyIndexes.get(viewer);
  if (known) return known;
  const entry = FRAMES[viewer];
  const made = (async () => {
    if (!entry?.lazy) return null;
    const bytes = await fetchChecked(entry.lazy.url, entry.lazy.sha256);
    return JSON.parse(new TextDecoder().decode(bytes)) as LazyIndex;
  })();
  lazyIndexes.set(viewer, made);
  made.catch(() => lazyIndexes.delete(viewer));
  return made;
}

/**
 * One of the viewer's own files a frame asked for by name (a cmap, a font). Only a name in the viewer's fixed list
 * is fetched; anything else, and a file that cannot be fetched, gives null. The kept bytes are copied for each caller.
 */
export async function loadLazyAsset(viewer: string, name: string): Promise<ArrayBuffer | null> {
  try {
    const index = await lazyIndex(viewer);
    const item = index && Object.prototype.hasOwnProperty.call(index, name) ? index[name] : undefined;
    if (!item) return null;
    const key = `${viewer}/${name}`;
    let pending = lazyFiles.get(key);
    if (!pending) {
      pending = fetchChecked(item.url, item.sha256);
      lazyFiles.set(key, pending);
      pending.catch(() => lazyFiles.delete(key));
    }
    return (await pending).slice(0);
  } catch {
    return null;
  }
}

export function forgetLoadedFrames(): void {
  kept.clear();
  lazyIndexes.clear();
  lazyFiles.clear();
}
