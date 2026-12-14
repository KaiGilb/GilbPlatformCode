// The bytes of the files opened in this session, so the same file is not read from the vault twice (open it, open another, come back).
// In memory only (a Map in this module): never localStorage, IndexedDB or the Cache API, so nothing of a person's files is left on the device.
// Keyed by the file's id with its write time and size (the vault row carries no content hash), so a file that changed is read again.
// Up to CACHE_LIMIT_BYTES in all; the file used least recently is dropped first. Cleared at sign-out: the host calls clearFileBytes.

export const CACHE_LIMIT_BYTES = 120 * 1024 * 1024;

type Keyed = { id: string; updatedAt: number | string; byteSize: number };

const kept = new Map<string, Blob>();
let total = 0;

export function fileBytesKey(file: Keyed): string {
  return `${file.id}|${file.updatedAt}|${file.byteSize}`;
}

/** The kept bytes of this file, or null. A hit makes it the most recently used. */
export function getFileBytes(key: string): Blob | null {
  const blob = kept.get(key);
  if (!blob) return null;
  kept.delete(key);
  kept.set(key, blob);
  return blob;
}

function drop(key: string): void {
  const blob = kept.get(key);
  if (!blob) return;
  total -= blob.size;
  kept.delete(key);
}

/** Keep these bytes. An older version of the same file goes; so does whatever must go for the limit, oldest use first. A file over the limit alone is not kept. */
export function putFileBytes(key: string, blob: Blob): void {
  const id = key.slice(0, key.indexOf("|"));
  for (const other of [...kept.keys()]) if (other.startsWith(`${id}|`)) drop(other);
  if (blob.size > CACHE_LIMIT_BYTES) return;
  kept.set(key, blob);
  total += blob.size;
  for (const oldest of kept.keys()) {
    if (total <= CACHE_LIMIT_BYTES) break;
    drop(oldest);
  }
}

/** Everything kept is dropped: the next person in this tab starts with none of the last one's files. */
export function clearFileBytes(): void {
  kept.clear();
  total = 0;
}

/** How much is kept now (for tests and for the meter). */
export function fileBytesKept(): { files: number; bytes: number } {
  return { files: kept.size, bytes: total };
}
