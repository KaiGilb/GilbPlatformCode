// GZ1: the plan-limits reading (bridge hello `limits`, turn event `rate_limits`). MOCK: stand-in bridge answers. The type parses and rejects bad values.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createClaudeCodeClient, parsePlanLimits, type ClaudeCodeStreamEvent } from "./index";

const PLATFORM = "https://platform.example.test";
const CONTEXT_URL = `${PLATFORM}/base/ai/claude-code/context`;
const BRIDGE = "http://127.0.0.1:47821";
const GOOD = { status: "allowed", rateLimitType: "seven_day", isUsingOverage: false, seenAt: "2026-12-04T12:00:00.000Z", windows: [{ name: "seven_day", utilization: 0.37, resetsAt: 1795312800, status: "allowed" }, { name: "five_hour", utilization: 0.2, resetsAt: 1795000000, status: "allowed_warning", surpassedThreshold: 0.5 }] };

let fetchMock: ReturnType<typeof vi.fn>;
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
beforeEach(() => {
  fetchMock = vi.fn();
  vi.stubGlobal("fetch", fetchMock);
  localStorage.clear();
});
afterEach(() => vi.unstubAllGlobals());
const mk = () => {
  const c = createClaudeCodeClient({ principal: "p", platformOrigin: PLATFORM, bridgeUrl: BRIDGE, getAuthHeaders: () => ({}) });
  c.save("s3cret");
  return c;
};

describe("parsePlanLimits", () => {
  it("parses a good reading and keeps only the known fields", () => {
    expect(parsePlanLimits({ ...GOOD, uuid: "x", extra: 1, windows: [{ ...GOOD.windows[0], session_id: "s" }, GOOD.windows[1]] })).toEqual(GOOD);
  });
  it("rejects what is not a reading", () => {
    for (const bad of [null, undefined, 3, "x", [], {}, { ...GOOD, status: "maybe" }, { ...GOOD, windows: [] }, { ...GOOD, windows: "no" }, { ...GOOD, seenAt: "yesterday-ish" }, { ...GOOD, seenAt: 5 }]) expect(parsePlanLimits(bad)).toBeNull();
  });
  it("drops a bad window, keeps the good one; rejects when none is left", () => {
    const w = GOOD.windows[0]!;
    const got = parsePlanLimits({ ...GOOD, windows: [{ ...w, utilization: 1.5 }, { ...w, utilization: -0.1 }, { ...w, utilization: NaN }, { ...w, resetsAt: "x" }, { ...w, resetsAt: 12.5 }, { ...w, status: "nope" }, { ...w, name: "Bad Name" }, GOOD.windows[1]] });
    expect(got?.windows).toEqual([GOOD.windows[1]]);
    expect(parsePlanLimits({ ...GOOD, windows: [{ ...w, utilization: 2 }] })).toBeNull();
  });
  it("drops invalid optional fields instead of the reading", () => {
    const got = parsePlanLimits({ ...GOOD, rateLimitType: "Bad Type!", isUsingOverage: "yes", windows: [{ ...GOOD.windows[0], surpassedThreshold: 7 }] });
    expect(got).toEqual({ status: "allowed", seenAt: GOOD.seenAt, windows: [GOOD.windows[0]] });
  });
});

describe("bridgeInfo and the turn event carry limits", () => {
  it("bridgeInfo returns limits when the hello has a valid one, none for a bad or missing one", async () => {
    fetchMock.mockImplementation(async () => json(200, { bridge: "gilb-claude-code-bridge", build: "0.5.6", limits: GOOD }));
    expect((await mk().bridgeInfo()).limits).toEqual(GOOD);
    fetchMock.mockImplementation(async () => json(200, { bridge: "gilb-claude-code-bridge", build: "0.5.6", limits: { status: "bad" } }));
    expect("limits" in (await mk().bridgeInfo())).toBe(false);
    fetchMock.mockImplementation(async () => json(200, { bridge: "gilb-claude-code-bridge", build: "0.5.4" }));
    expect("limits" in (await mk().bridgeInfo())).toBe(false);
  });
  it("a rate_limits event reaches onEvent only when valid, and only the parsed fields", async () => {
    fetchMock.mockImplementation(async (url: string) => {
      if (url === CONTEXT_URL) return json(200, { system: "s", tools: [] });
      const frames: [string, unknown][] = [["start", { ok: true, turnId: "t1" }], ["rate_limits", { limits: { ...GOOD, uuid: "u" } }], ["rate_limits", { limits: { status: "x" } }], ["rate_limits", "junk"], ["message", { role: "assistant", content: "done", model: "m" }]];
      if (url === `${BRIDGE}/v1/turn`) return new Response(frames.map(([e, d]) => `event: ${e}\ndata: ${JSON.stringify(d)}\n\n`).join(""), { status: 200, headers: { "content-type": "text/event-stream" } });
      return json(200, { ok: true });
    });
    const got: ClaudeCodeStreamEvent[] = [];
    await mk().sendTurn([{ role: "user", content: "hi" }], { thread: "T", onEvent: (e: ClaudeCodeStreamEvent) => got.push(e) });
    const lim = got.filter((e) => e.event === "rate_limits");
    expect(lim).toEqual([{ event: "rate_limits", data: { limits: GOOD } }]);
  });
});
