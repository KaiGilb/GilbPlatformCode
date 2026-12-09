// Client 0.4.1: `bridgePost` lets the page call the bridge's /v1/settings/* and /v1/actions/* routes with the pairing's own
// authentication, without ever seeing the secret. Closed allow-list of paths; HTTP 4xx comes back as data, not as a throw.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BRIDGE_POST_PATHS, ClaudeCodeBridgeError, createClaudeCodeClient } from "./client";

const PLATFORM = "https://platform.example.test";
const BRIDGE = "http://127.0.0.1:47821";
const SECRET = "s3cret-pairing";

let fetchMock: ReturnType<typeof vi.fn>;
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
function mk() {
  return createClaudeCodeClient({ principal: "p", platformOrigin: PLATFORM, bridgeUrl: BRIDGE, getAuthHeaders: () => ({}) });
}
beforeEach(() => {
  fetchMock = vi.fn();
  vi.stubGlobal("fetch", fetchMock);
  localStorage.clear();
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe("bridgePost (direct)", () => {
  // Spec: the card calls the paired bridge with the pairing's authentication; the page never holds the secret
  it("an allowed path sends the secret header and the JSON body, and returns { status, json }", async () => {
    const client = mk();
    client.save(SECRET);
    fetchMock.mockResolvedValue(json(200, { requests: [] }));
    const out = await client.bridgePost("/v1/actions/requests", { project: "alpha" });
    expect(out).toEqual({ status: 200, json: { requests: [] } });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe(`${BRIDGE}/v1/actions/requests`);
    expect(init.method).toBe("POST");
    expect(init.headers["x-bridge-secret"]).toBe(SECRET);
    expect(init.headers["content-type"]).toBe("application/json");
    expect(JSON.parse(init.body)).toEqual({ project: "alpha" });
  });

  it("every path of the allow-list is accepted", async () => {
    const client = mk();
    client.save(SECRET);
    expect(BRIDGE_POST_PATHS).toEqual([
      "/v1/settings/requests", "/v1/settings/grant", "/v1/settings/decline", "/v1/settings/grants", "/v1/settings/revoke",
      "/v1/actions/requests", "/v1/actions/approve", "/v1/actions/decline", "/v1/actions/status", "/v1/actions/confirm",
      "/v1/style/apply", "/v1/style/undo",
    ]);
    for (const p of BRIDGE_POST_PATHS) {
      fetchMock.mockResolvedValueOnce(json(200, { ok: true }));
      expect((await client.bridgePost(p, {})).status).toBe(200);
    }
    expect(fetchMock).toHaveBeenCalledTimes(BRIDGE_POST_PATHS.length);
  });

  it.each(["/v1/turn", "/v1/hello", "/v1/settings/../hello", "/v1/actions/approve?x=1", "/v1/actions/approve/", "/v1/Actions/approve", "http://evil.test/v1/actions/approve", "//evil.test/v1/actions/approve", "v1/actions/approve", ""])(
    "a disallowed path (%j) throws before any network call",
    async (path) => {
      const client = mk();
      client.save(SECRET);
      await expect(client.bridgePost(path, {})).rejects.toThrow();
      expect(fetchMock).not.toHaveBeenCalled();
    },
  );

  it("a 4xx comes back as status and json, not as a throw", async () => {
    const client = mk();
    client.save(SECRET);
    fetchMock.mockResolvedValue(json(409, { error: "Already decided." }));
    expect(await client.bridgePost("/v1/actions/approve", { requestId: "r1" })).toEqual({ status: 409, json: { error: "Already decided." } });
  });

  it("a body that is not JSON gives json null", async () => {
    const client = mk();
    client.save(SECRET);
    fetchMock.mockResolvedValue(new Response("nope", { status: 502 }));
    expect(await client.bridgePost("/v1/actions/status", {})).toEqual({ status: 502, json: null });
  });

  it("a network failure throws", async () => {
    const client = mk();
    client.save(SECRET);
    fetchMock.mockRejectedValue(new TypeError("Failed to fetch"));
    await expect(client.bridgePost("/v1/actions/requests", {})).rejects.toBeInstanceOf(ClaudeCodeBridgeError);
  });

  it("not paired throws and makes no request", async () => {
    const client = mk();
    await expect(client.bridgePost("/v1/actions/requests", {})).rejects.toBeInstanceOf(ClaudeCodeBridgeError);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("bridgePost (relay)", () => {
  it("goes through the open relay window with the secret, never also direct", async () => {
    const win = { closed: false, postMessage: vi.fn(), focus: vi.fn(), close: vi.fn() };
    (window as unknown as { open: unknown }).open = vi.fn(() => win);
    const client = mk();
    client.save(SECRET);
    const opened = client.openRelay();
    const ready = new Event("message");
    Object.defineProperties(ready, { data: { value: { type: "gilb-bridge-ready", build: "0.1.7" } }, source: { value: win }, origin: { value: BRIDGE } });
    window.dispatchEvent(ready);
    expect(await opened).toBe(true);

    const p = client.bridgePost("/v1/settings/grants", { project: "alpha" });
    let req: { id: string; path: string; headers: Record<string, string>; body?: string } | undefined;
    for (let i = 0; i < 100000 && !req; i++) {
      await new Promise((r) => setImmediate(r));
      req = win.postMessage.mock.calls.map((c) => c[0] as { type: string; id: string; path: string; headers: Record<string, string>; body?: string }).find((m) => m.type === "gilb-bridge-req");
    }
    expect(req!.path).toBe("/v1/settings/grants");
    expect(req!.headers["x-bridge-secret"]).toBe(SECRET);
    expect(JSON.parse(req!.body!)).toEqual({ project: "alpha" });
    const deliver = (data: unknown) => {
      const ev = new Event("message");
      Object.defineProperties(ev, { data: { value: data }, source: { value: win }, origin: { value: BRIDGE } });
      window.dispatchEvent(ev);
    };
    deliver({ type: "gilb-bridge-head", id: req!.id, status: 403, contentType: "application/json" });
    deliver({ type: "gilb-bridge-res", id: req!.id, status: 403, headers: { "content-type": "application/json" }, body: '{"error":"Not over the relay."}' });
    expect(await p).toEqual({ status: 403, json: { error: "Not over the relay." } });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
