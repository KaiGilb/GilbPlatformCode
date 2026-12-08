// Client 0.4.13: applyStyle() (POST /v1/style/apply), undoStyle() (POST /v1/style/undo) and the `styleApply` field of bridgeInfo(). MOCK: a stub fetch plays the bridge.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BRIDGE_POST_PATHS, createClaudeCodeClient, type ApplyStyleResult } from "./client";

const BRIDGE = "http://127.0.0.1:47821";
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const client = createClaudeCodeClient({ principal: "p", platformOrigin: "https://platform.example.test", bridgeUrl: BRIDGE, getAuthHeaders: () => ({}) });
let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
  fetchMock = vi.fn();
  vi.stubGlobal("fetch", fetchMock);
  localStorage.clear();
});
afterEach(() => vi.unstubAllGlobals());

describe("applyStyle", () => {
  it("posts project, sheet and app to /v1/style/apply with the secret, and types the answer", async () => {
    client.save("s3cret");
    const answer = { ok: true, file: "p1/app/public/style.tokens.json", app: "app", undo: true };
    fetchMock.mockImplementation(async () => json(200, answer));
    const r: ApplyStyleResult = await client.applyStyle({ project: "p1", sheet: { version: 1 }, app: "app" });
    expect(r).toEqual(answer);
    if (r.ok) expect(r.undo).toBe(true);
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe(`${BRIDGE}/v1/style/apply`);
    expect(init.method).toBe("POST");
    expect(init.headers["x-bridge-secret"]).toBe("s3cret");
    expect(JSON.parse(init.body)).toEqual({ project: "p1", sheet: { version: 1 }, app: "app" });
    await client.applyStyle({ project: "p1", sheet: { version: 1 } });
    expect(JSON.parse(fetchMock.mock.calls[1]![1].body)).toEqual({ project: "p1", sheet: { version: 1 } });
  });
  it("a refusal is data, with apps and url when the bridge sends them; it never throws", async () => {
    client.save("s3cret");
    fetchMock.mockImplementationOnce(async () => json(409, { ok: false, reason: "several_apps", apps: [".", "web"] }));
    expect(await client.applyStyle({ project: "p1", sheet: { version: 1 } })).toEqual({ ok: false, reason: "several_apps", apps: [".", "web"] });
    fetchMock.mockImplementationOnce(async () => json(409, { ok: false, reason: "saved_style_wins", url: "https://x.example.test/s" }));
    expect(await client.applyStyle({ project: "p1", sheet: { version: 1 } })).toEqual({ ok: false, reason: "saved_style_wins", url: "https://x.example.test/s" });
    fetchMock.mockImplementationOnce(async () => json(413, { ok: false, reason: "too_big" }));
    expect((await client.applyStyle({ project: "p1", sheet: { version: 1 } })).ok).toBe(false);
  });
  it("unpaired, unreachable and an older bridge each give a reason, not a throw", async () => {
    expect(await client.applyStyle({ project: "p1", sheet: { version: 1 } })).toEqual({ ok: false, reason: "unpaired" });
    expect(fetchMock).not.toHaveBeenCalled();
    client.save("s3cret");
    fetchMock.mockImplementationOnce(async () => { throw new TypeError("failed"); });
    expect(await client.applyStyle({ project: "p1", sheet: { version: 1 } })).toEqual({ ok: false, reason: "unreachable" });
    fetchMock.mockImplementationOnce(async () => json(404, { error: "not found" }));
    expect(await client.applyStyle({ project: "p1", sheet: { version: 1 } })).toEqual({ ok: false, reason: "unsupported" });
    fetchMock.mockImplementationOnce(async () => json(401, { error: "Pair first." }));
    expect(await client.applyStyle({ project: "p1", sheet: { version: 1 } })).toEqual({ ok: false, reason: "unpaired" });
  });
});

describe("undoStyle", () => {
  it("posts project (and app) to /v1/style/undo and types the answer", async () => {
    client.save("s3cret");
    fetchMock.mockImplementation(async () => json(200, { ok: true, restored: true }));
    expect(await client.undoStyle({ project: "p1", app: "web" })).toEqual({ ok: true, restored: true });
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe(`${BRIDGE}/v1/style/undo`);
    expect(init.headers["x-bridge-secret"]).toBe("s3cret");
    expect(JSON.parse(init.body)).toEqual({ project: "p1", app: "web" });
    fetchMock.mockImplementationOnce(async () => json(409, { ok: false, reason: "changed_since" }));
    expect(await client.undoStyle({ project: "p1" })).toEqual({ ok: false, reason: "changed_since" });
    expect(JSON.parse(fetchMock.mock.calls[1]![1].body)).toEqual({ project: "p1" });
  });
});

describe("bridgeInfo and bridgePost", () => {
  it("styleApply is reported only for a literal true", async () => {
    fetchMock.mockImplementation(async () => json(200, { bridge: "gilb-claude-code-bridge", build: "0.5.13", styleApply: true }));
    expect((await client.bridgeInfo()).styleApply).toBe(true);
    fetchMock.mockImplementation(async () => json(200, { bridge: "gilb-claude-code-bridge", build: "0.5.13", styleApply: "yes" }));
    expect("styleApply" in (await client.bridgeInfo())).toBe(false);
  });
  it("both routes are on the bridgePost allow-list", () => {
    expect(BRIDGE_POST_PATHS).toContain("/v1/style/apply");
    expect(BRIDGE_POST_PATHS).toContain("/v1/style/undo");
  });
});
