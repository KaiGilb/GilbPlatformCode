// @vitest-environment node
// Bridge 0.5.10: a request over its route's size limit is ANSWERED (413 JSON, code TooLarge, CORS on it), never dropped. A dropped socket makes the page's
// fetch throw, and the page then says "the bridge is not reachable". /v1/tool-result takes up to 16 MB, like the turn routes. A body past 4x the limit is still cut.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createBridge } from "../bridge/bridge.mjs";
import { removeTestDir } from "./testTeardown.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const FAKE = path.join(HERE, "fake-claude.mjs");
const APP = "http://localhost:5197";
const MB = 1024 * 1024;
let dir, bridge, base, secret;

beforeEach(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "bridge-toolarge-"));
  bridge = createBridge({ port: 0, claudeBin: FAKE, allowedOrigins: [APP], workDir: path.join(dir, "work"), env: { ...process.env, FAKE_CLAUDE_LOG: path.join(dir, "claude.log") } });
  await bridge.start();
  base = `http://127.0.0.1:${bridge.port}`;
  const r = await fetch(`${base}/v1/pair`, { method: "POST", headers: { "content-type": "application/json", origin: APP }, body: JSON.stringify({ code: bridge.pairingCode }) });
  secret = (await r.json()).secret;
});
afterEach(async () => {
  await bridge.close();
  await removeTestDir(dir);
});

const post = (p, body) => fetch(`${base}${p}`, { method: "POST", headers: { "content-type": "application/json", "x-bridge-secret": secret, origin: APP }, body });
const filler = (mb, key = "system") => JSON.stringify({ [key]: "x".repeat(mb * MB) });

describe("a request over the limit gets a readable 413", () => {
  it("17 MB to /v1/turn (limit 16 MB): 413 JSON with code TooLarge and CORS", async () => {
    const r = await post("/v1/turn", filler(17));
    expect(r.status).toBe(413);
    expect(r.headers.get("access-control-allow-origin")).toBe(APP);
    expect(r.headers.get("connection")).toBe("close");
    const b = await r.json();
    expect(b.code).toBe("TooLarge");
    expect(b.error).toBe("The request is larger than 16 MB.");
  });
  it("3 MB to a 2 MB route (/v1/turn/cancel): 413 JSON, CORS", async () => {
    const r = await post("/v1/turn/cancel", filler(3, "turnId"));
    expect(r.status).toBe(413);
    expect(r.headers.get("access-control-allow-origin")).toBe(APP);
    const b = await r.json();
    expect(b.code).toBe("TooLarge");
    expect(b.error).toBe("The request is larger than 2 MB.");
  });
  it("a body past 4x the limit (9 MB to a 2 MB route) still loses its connection", async () => {
    await expect(post("/v1/turn/cancel", filler(9, "turnId"))).rejects.toThrow();
  });
  it("the bridge still answers after an oversized request", async () => {
    await post("/v1/turn/cancel", filler(3, "turnId"));
    const h = await fetch(`${base}/v1/hello`);
    expect(h.status).toBe(200);
  });
});

describe("/v1/tool-result takes up to 16 MB", () => {
  for (const mb of [3, 15]) {
    it(`${mb} MB is read (the call is unknown, so 404, not 413)`, async () => {
      const r = await post("/v1/tool-result", JSON.stringify({ turnId: "t", id: "i", result: "y".repeat(mb * MB), isError: false }));
      expect(r.status).toBe(404);
    });
  }
  it("17 MB is a readable 413", async () => {
    const r = await post("/v1/tool-result", JSON.stringify({ turnId: "t", id: "i", result: "y".repeat(17 * MB), isError: false }));
    expect(r.status).toBe(413);
    expect((await r.json()).code).toBe("TooLarge");
  });
});
