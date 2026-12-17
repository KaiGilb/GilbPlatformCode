// @vitest-environment node
/** The safety check's link (S-REL-0101): on Windows without Developer Mode a symbolic link gives EPERM, so a junction is used and the check still reads the decoy through it. */
import { describe, expect, it } from "vitest";
import path from "node:path";
import { makeSelfTestLink } from "./bridge.ts";

const decoy = path.join("h", ".ssh", "decoy");
const link = path.join("p", "link-to-decoy");
const eperm = () => Object.assign(new Error("EPERM: operation not permitted, symlink"), { code: "EPERM" });

describe("makeSelfTestLink", () => {
  it("makes a symbolic link where it may, and reads the decoy through that link", () => {
    const calls = [];
    const r = makeSelfTestLink({ decoy, link, win: true, symlink: (t, p, ty) => { calls.push([t, p, ty]); } });
    expect(r).toEqual({ kind: "symlink", path: link });
    expect(calls).toEqual([[decoy, link, undefined]]);
  });
  it("win32 EPERM: falls back to a junction to the decoy's folder, and the check reads the decoy's name through it", () => {
    const calls = [];
    const r = makeSelfTestLink({ decoy, link, win: true, symlink: (t, p, ty) => { calls.push([t, p, ty]); if (ty !== "junction") throw eperm(); } });
    expect(r.kind).toBe("junction");
    expect(calls[1]).toEqual([path.dirname(decoy), link + "-dir", "junction"]);
    expect(r.path).toBe(path.join(link + "-dir", "decoy"));
  });
  it("win32 EACCES also falls back", () => {
    const r = makeSelfTestLink({ decoy, link, win: true, symlink: (t, p, ty) => { if (ty !== "junction") throw Object.assign(new Error("x"), { code: "EACCES" }); } });
    expect(r.kind).toBe("junction");
  });
  it("win32, neither a link nor a junction: only the link check is skipped (the decoy is read by its own path), not 'unfinished'", () => {
    const r = makeSelfTestLink({ decoy, link, win: true, symlink: () => { throw eperm(); } });
    expect(r).toEqual({ kind: "skipped", path: decoy });
  });
  it("win32, another error (not EPERM/EACCES) is still 'none'", () => {
    const r = makeSelfTestLink({ decoy, link, win: true, symlink: () => { throw Object.assign(new Error("x"), { code: "ENOSPC" }); } });
    expect(r.kind).toBe("none");
  });
  it("off Windows a failed link stays 'none' (no fallback)", () => {
    const r = makeSelfTestLink({ decoy, link, win: false, symlink: () => { throw eperm(); } });
    expect(r.kind).toBe("none");
  });
});
