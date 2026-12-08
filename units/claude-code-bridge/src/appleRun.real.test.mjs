// @vitest-environment node
// run_apple_app, REAL: the actual Xcode and Simulator on this Mac. Runs only with AR1_REAL=1 (it takes a minute and starts a Simulator device).
//   AR1_PROJECT_DIR  a folder holding one .xcodeproj (copied into a temp project folder first)
//   AR1_DEVICE       the name of the Simulator device to use
//   AR1_MARKER       (optional) a file a Run Script writes: it must not exist before the grant and must exist after it
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import * as A from "./appleRun.ts";

const real = process.env.AR1_REAL === "1" && process.platform === "darwin";
(real ? describe : describe.skip)("run_apple_app with the real Xcode (REAL)", () => {
  it("waits without a grant (and a Run Script does NOT run), then builds, launches and returns a screenshot after the grant", async () => {
    const src = process.env.AR1_PROJECT_DIR;
    const proj = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "ar1real-")));
    fs.cpSync(src, proj, { recursive: true });
    const xp = fs.readdirSync(proj).find((n) => n.endsWith(".xcodeproj"));
    const own = path.join(fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "ar1own-"))), "apple");
    fs.mkdirSync(own, { recursive: true });
    const marker = process.env.AR1_MARKER;
    if (marker) fs.rmSync(marker, { force: true });
    let granted = false; let asked = 0;
    const d = { project: proj, projectName: "ar1real", ownRoot: own, protectedHit: () => null, writeBlock: () => null, hasGrant: () => granted, requestGrant: () => { asked += 1; }, busy: new Set(), platform: "darwin", env: process.env, log: (l) => console.log(l) };
    const a = { path: xp, device: process.env.AR1_DEVICE };
    const first = await A.runAppleApp(a, d);
    expect(first.text).toBe(A.WAITING_TEXT);
    expect(asked).toBe(1);
    if (marker) expect(fs.existsSync(marker)).toBe(false);
    expect(fs.existsSync(path.join(own, "ar1real"))).toBe(false);
    granted = true;
    const second = await A.runAppleApp(a, d);
    console.log(second.text);
    expect(second.isError).toBe(false);
    const j = JSON.parse(second.text);
    expect(j).toMatchObject({ status: "ok", bundleId: "com.ar1.sample", launched: true });
    expect(second.image?.mimeType).toBe("image/png");
    const shot = path.join(proj, j.screenshot);
    fs.copyFileSync(shot, path.join(process.env.AR1_OUT, "tool-screenshot.png"));
    if (marker) expect(fs.existsSync(marker)).toBe(true);
  }, 900_000);
});
