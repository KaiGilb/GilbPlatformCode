import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("virtual:fileview-frames", () => ({ FRAMES: {} }));

import * as unit from "./index";
import * as words from "./fileViewWords";
import { fileBytesKept, getFileBytes, putFileBytes } from "./fileBytesCache";

const EXPECTED = [
  "AUTO_OPEN_BYTES", "FILE_EMPTY_BODY", "FILE_TOO_LARGE", "FileView", "FileViewHostContext", "MARKDOWN_FRAME_MAX_BYTES", "MAX_VIEW_BYTES",
  "clearFileBytes", "default", "useFileViewHost", "viewKind",
];

beforeEach(() => unit.clearFileBytes());

describe("the unit's exports", () => {
  it("are exactly this list", () => {
    expect(Object.keys(unit).sort()).toEqual([...EXPECTED].sort());
  });
  it("the default export is the FileView component", () => {
    expect(unit.default).toBe(unit.FileView);
  });
  it("the limits are 50 MB to show, 10 MB to open by itself, and 2 MB for a Markdown frame", () => {
    expect(unit.MAX_VIEW_BYTES).toBe(50 * 1024 * 1024);
    expect(unit.AUTO_OPEN_BYTES).toBe(10 * 1024 * 1024);
    expect(unit.MARKDOWN_FRAME_MAX_BYTES).toBe(2 * 1024 * 1024);
  });
  it("the two details of a failed read are the words the source used", () => {
    expect(unit.FILE_TOO_LARGE).toBe("too large");
    expect(unit.FILE_EMPTY_BODY).toBe("empty body");
  });
  it("viewKind picks the viewer", () => {
    expect(unit.viewKind("a.pdf", "")).toBe("pdf");
    expect(unit.viewKind("a.md", "")).toBe("markdown");
    expect(unit.viewKind("a", "image/png")).toBe("image");
    expect(unit.viewKind("a.zip", "application/zip")).toBeNull();
  });
  it("clearFileBytes empties the cache the viewer keeps opened files in", () => {
    putFileBytes("f1|1|3", new Blob(["abc"]));
    expect(fileBytesKept()).toEqual({ files: 1, bytes: 3 });
    unit.clearFileBytes();
    expect(fileBytesKept()).toEqual({ files: 0, bytes: 0 });
    expect(getFileBytes("f1|1|3")).toBeNull();
  });
});

describe("the words", () => {
  const strings = (v: unknown): string[] => (typeof v === "string" ? [v] : v && typeof v === "object" ? Object.values(v).flatMap(strings) : []);
  it("none of them names a host or an app (no 'gilb' in any word)", () => {
    const all = Object.values(words).flatMap(strings);
    expect(all.length).toBeGreaterThan(20);
    expect(all.filter((w) => /gilb/i.test(w))).toEqual([]);
  });
  it("the app is named 'the app'", () => {
    expect(words.CANNOT).toBe("The app can't show this file yet.");
    expect(words.UNREADABLE).toBe("The app can't read this file.");
    expect(words.FRAME_WORDS.locked).toBe("This file is locked, so the app can't show it.");
    expect(words.FRAME_WORDS.updated).toBe("The app has been updated. Reload the page.");
    expect(words.OWN_WORDS.pdf.unreadable).toBe("The app can't read this PDF.");
  });
});
