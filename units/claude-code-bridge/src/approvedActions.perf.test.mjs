// @vitest-environment node
// Approved actions (0.4.2, fix round 2, batch 7): the redactor stays fast on hostile lines (hacker R3-1: a long run of [a-z0-9_.-] made the secret-name pattern
// quadratic and froze the bridge's single thread for seconds), and the new patterns of R3-2 are linear too.
// MOCK: made-up text fed to createRedactor; nothing here is a credential and no value looks like one to a scanner (built at run time). The limits (200 ms,
// 500 ms) are generous on purpose: they must hold on a slow Windows CI machine, and a quadratic regex misses them by seconds, not by milliseconds.
import { describe, expect, it } from "vitest";
import { createRedactor, runCommand, MAX_LINE } from "./approvedActions.ts";

const timed = (line, o) => { const r = createRedactor(o); const t0 = performance.now(); const out = r(line); return { ms: performance.now() - t0, out }; };

describe("createRedactor: speed on hostile lines (R3-1)", () => {
  // Spec: R3-1 — each of the hacker's three inputs redacts in under 200 ms (997ae189: 9018 ms, 10629 ms and 2425 ms).
  it.each([
    ["a x 100,000", () => "a".repeat(100_000)],
    ["password x 15,000", () => "password".repeat(15_000)],
    ["64 KB of hex", () => "0123456789abcdef".repeat(4096)],
  ])("%s: under 200 ms", (name, make) => {
    const { ms } = timed(make());
    console.log(`PERF ${name}: ${ms.toFixed(1)} ms`);
    expect(ms, name).toBeLessThan(200);
  }, 120_000);
  // Spec: R3-1 — the PATTERNS alone are fast too: with the 8 KB cut raised out of the way, the same hostile runs (and a long run of scheme-like parts) stay under 200 ms.
  // The cut also protects them, so this is the test that fails when a pattern's own bound is taken away.
  it.each([
    ["a x 100,000", () => "a".repeat(100_000)],
    ["password x 15,000", () => "password".repeat(15_000)],
    ["64 KB of hex", () => "0123456789abcdef".repeat(4096)],
    ["scheme-like parts x 50,000", () => "a-".repeat(50_000) + "b"],
    ["token names x 20,000", () => "a_token".repeat(20_000)],
  ])("without the line cut, %s: under 200 ms", (name, make) => {
    const { ms } = timed(make(), { maxLine: Infinity });
    console.log(`PERF no cut, ${name}: ${ms.toFixed(1)} ms`);
    expect(ms, name).toBeLessThan(200);
  }, 120_000);
  // Spec: R3-1 — one 1 MB line is cut at 8 KB before any pattern runs: under 500 ms, and what is kept says it was cut.
  it("a 1 MB single line: under 500 ms, cut at 8 KB and marked", () => {
    const { ms, out } = timed("a-".repeat(524_288));
    console.log(`PERF 1 MB line: ${ms.toFixed(1)} ms`);
    expect(ms).toBeLessThan(500);
    expect(out.endsWith("[line cut at 8 KB]")).toBe(true);
    expect(out.length).toBeLessThan(8192 + 40);
  }, 120_000);
  // Spec: R3-1 — a line of exactly the cap is kept whole and unmarked; one char more is cut.
  it("the 8 KB cap is exact: 8192 characters stay whole, 8193 are cut, back to the last whitespace (at most 256 back)", () => {
    expect(timed("x".repeat(8192)).out).toBe("x".repeat(8192));
    const spaced = "x ".repeat(4096) + "y"; // 8193 characters; the last space is at index 8191
    expect(timed(spaced).out).toBe(spaced.slice(0, 8191) + " [line cut at 8 KB]");
    expect(timed("x".repeat(8193)).out).toBe("x".repeat(8192 - 256) + " [line cut at 8 KB]"); // no whitespace in the last 256: 256 characters go
  });
  // Spec: R3-1 / R3-2 — every pattern family stays linear on a line built to make it back up: repeated scheme parts, JWT starts, quote openers, header names, flag names.
  it.each([
    ["scheme parts", () => "a-".repeat(4000) + "b"],
    ["JWT starts", () => "eyJ".repeat(2700)],
    ["quote openers", () => "password\":\"".repeat(700)],
    ["escaped quotes", () => "password\":\"" + "\\\"".repeat(4000)],
    ["URL userinfo", () => "a://:".repeat(1600)],
    ["Authorization", () => "Authorization: ".repeat(540)],
    ["flags", () => "--password ".repeat(700) + "-u a ".repeat(1000)],
    ["cookie", () => "Set-Cookie: ".repeat(680)],
    ["spaces after a name", () => "password" + " ".repeat(8000) + "x"],
    ["bearer", () => "Bearer ".repeat(1100)],
    ["at signs", () => "h://u:" + "@".repeat(8000)],
  ])("%s: under 200 ms", (name, make) => {
    const { ms } = timed(make());
    expect(ms, name).toBeLessThan(200);
  }, 60_000);

  // Spec: R3-1 — the runner never buffers more than a line's worth: 3 MB with no newline arrives as ONE cut line (one char over the cap, so the redactor marks it),
  // the rest of that line is dropped, and the next line after the newline comes through whole. (MOCK child, no process is started.)
  it("runCommand: a 3 MB line with no newline is handed on cut, the rest is dropped and the next line is whole", async () => {
    const h = {};
    const child = { stdout: { on: (e, f) => (h["o" + e] = f) }, stderr: { on() {} }, on: (e, f) => (h[e] = f), kill() {} };
    const spawnFake = () => { setImmediate(() => { for (let i = 0; i < 48; i++) h.odata(Buffer.from("x".repeat(64 * 1024))); h.odata(Buffer.from("tail\nnext line\n")); h.close(0, null); }); return child; };
    const lines = [];
    const t0 = performance.now();
    expect(await runCommand(spawnFake, ["/usr/bin/ssh"], {}, (l) => lines.push(l))).toBe(0);
    expect(performance.now() - t0).toBeLessThan(500);
    expect(lines).toHaveLength(2);
    expect(lines[0]).toHaveLength(MAX_LINE + 1);
    expect(lines[1]).toBe("next line");
    const r = createRedactor();
    expect(r(lines[0]).endsWith("[line cut at 8 KB]")).toBe(true);
  });
});
