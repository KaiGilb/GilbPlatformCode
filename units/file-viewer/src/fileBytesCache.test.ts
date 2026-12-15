// The same file is not read twice in a session; up to 120 MB, least recently used out first; nothing on the device.
import { beforeEach, describe, expect, it } from "vitest";
import source from "./fileBytesCache.ts?raw";
import { CACHE_LIMIT_BYTES, clearFileBytes, fileBytesKept, fileBytesKey, getFileBytes, putFileBytes } from "./fileBytesCache";

const MB = 1024 * 1024;
/** A Blob that says it is `size` bytes (the cache counts `size`; no memory is spent). */
const fake = (size: number): Blob => Object.defineProperty(new Blob([]), "size", { value: size });

beforeEach(() => clearFileBytes());

describe("fileBytesCache", () => {
  it("keys a file by its id, write time and size", () => {
    expect(fileBytesKey({ id: "f1", updatedAt: 5, byteSize: 9 })).toBe("f1|5|9");
  });

  it("gives back the same bytes for the same key, and nothing for another", () => {
    const b = new Blob(["abc"]);
    putFileBytes("f1|1|3", b);
    expect(getFileBytes("f1|1|3")).toBe(b);
    expect(getFileBytes("f1|2|3")).toBeNull();
    expect(getFileBytes("f2|1|3")).toBeNull();
  });

  it("drops an older version of the same file when a newer one is kept", () => {
    putFileBytes("f1|1|3", new Blob(["abc"]));
    putFileBytes("f1|2|4", new Blob(["abcd"]));
    expect(getFileBytes("f1|1|3")).toBeNull();
    expect(fileBytesKept()).toEqual({ files: 1, bytes: 4 });
  });

  it("does not take f1 for f10 (the id ends at the bar)", () => {
    putFileBytes("f10|1|3", new Blob(["abc"]));
    putFileBytes("f1|1|3", new Blob(["abc"]));
    expect(getFileBytes("f10|1|3")).not.toBeNull();
  });

  it("holds at most 120 MB: the file used least recently goes first", () => {
    expect(CACHE_LIMIT_BYTES).toBe(120 * MB);
    putFileBytes("a|1|1", fake(50 * MB));
    putFileBytes("b|1|1", fake(50 * MB));
    // a is used again, so b is now the oldest.
    expect(getFileBytes("a|1|1")).not.toBeNull();
    putFileBytes("c|1|1", fake(50 * MB));
    expect(getFileBytes("b|1|1")).toBeNull();
    expect(getFileBytes("a|1|1")).not.toBeNull();
    expect(getFileBytes("c|1|1")).not.toBeNull();
    expect(fileBytesKept().bytes).toBe(100 * MB);
  });

  it("never holds more than the limit, whatever is put", () => {
    for (let i = 0; i < 20; i++) putFileBytes(`f${i}|1|1`, fake(30 * MB));
    expect(fileBytesKept().bytes).toBeLessThanOrEqual(CACHE_LIMIT_BYTES);
    expect(getFileBytes("f19|1|1")).not.toBeNull();
    expect(getFileBytes("f0|1|1")).toBeNull();
  });

  it("does not keep a single file over the limit, and keeps what was there", () => {
    putFileBytes("a|1|1", fake(10 * MB));
    putFileBytes("huge|1|1", fake(121 * MB));
    expect(getFileBytes("huge|1|1")).toBeNull();
    expect(getFileBytes("a|1|1")).not.toBeNull();
  });

  it("is emptied by clearFileBytes", () => {
    putFileBytes("a|1|1", fake(10 * MB));
    clearFileBytes();
    expect(getFileBytes("a|1|1")).toBeNull();
    expect(fileBytesKept()).toEqual({ files: 0, bytes: 0 });
  });

  it("uses no device store: it names none of localStorage, sessionStorage, indexedDB or the Cache API", () => {
    const code = source
      .split("\n")
      .filter((l) => !l.trim().startsWith("//"))
      .join("\n");
    expect(code).not.toMatch(/localStorage|sessionStorage|indexedDB|caches\.|\bCache\b/);
  });
});
