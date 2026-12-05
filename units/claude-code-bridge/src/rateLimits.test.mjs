// @vitest-environment node
// GZ1: the bridge keeps the latest rate_limit_event the CLI printed, validates it, and tells the page (turn event `rate_limits` and the paired hello `limits`). MOCK: a fake CLI stream.
import { afterEach, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createBridge } from "../bridge/bridge.mjs";
import { removeTestDir } from "./testTeardown.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const FAKE = path.join(HERE, "fake-claude.mjs");
const APP = "http://localhost:5197";
let dir;
const bridges = [];
async function start() {
  dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "bridge-limits-")));
  const home = path.join(dir, "home");
  fs.mkdirSync(path.join(home, ".gilb-claude-code-bridge"), { recursive: true });
  const bridge = createBridge({ port: 0, claudeBin: FAKE, allowedOrigins: [APP], workDir: path.join(dir, "work"), home, workspaceFile: path.join(home, ".gilb-claude-code-bridge", "workspace.json"), codePlatform: "darwin", env: { ...process.env, FAKE_CLAUDE_LOG: path.join(dir, "claude.log") } });
  bridges.push(bridge);
  await bridge.start();
  const base = `http://127.0.0.1:${bridge.port}`;
  const secret = (await (await fetch(`${base}/v1/pair`, { method: "POST", headers: { "content-type": "application/json", origin: APP }, body: JSON.stringify({ code: bridge.pairingCode }) })).json()).secret;
  return { base, secret };
}
afterEach(async () => {
  for (const b of bridges.splice(0)) await b.close();
  if (dir) await removeTestDir(dir);
  dir = undefined;
});
async function turn(b, prompt) {
  const res = await fetch(`${b.base}/v1/turn`, { method: "POST", headers: { "content-type": "application/json", origin: APP, "x-bridge-secret": b.secret }, body: JSON.stringify({ system: "You are the agent.", prompt }) });
  const text = await res.text();
  const events = [];
  for (const blk of text.split("\n\n")) {
    const e = /event: (.*)/.exec(blk)?.[1];
    const d = /data: (.*)/.exec(blk)?.[1];
    if (e && d) events.push([e, JSON.parse(d)]);
  }
  return { status: res.status, text, events };
}
const hello = async (b, paired) => (await fetch(`${b.base}/v1/hello`, { headers: { origin: APP, ...(paired ? { "x-bridge-secret": b.secret } : {}) } })).json();

describe("rate limits (GZ1, MOCK fake CLI)", () => {
  it("keeps the latest valid line, drops the broken and the out-of-range one, sends the event and puts it in the paired hello", async () => {
    const b = await start();
    expect((await hello(b, true)).limits).toBeUndefined();
    const r = await turn(b, "RATELIMITS please");
    expect(r.status).toBe(200);
    const evs = r.events.filter(([e]) => e === "rate_limits");
    expect(evs.length).toBe(2); // line 1 and line 4; the broken line and the out-of-range line send nothing
    const first = evs[0][1].limits;
    expect(first.windows).toEqual([{ name: "seven_day", utilization: 0.1, resetsAt: 1795312800, status: "allowed" }]);
    const last = evs[1][1].limits;
    expect(last.status).toBe("allowed_warning");
    expect(last.rateLimitType).toBe("seven_day");
    expect(last.isUsingOverage).toBe(false);
    // a new window name passes with its own name; a bad name is dropped; unknown keys are dropped; surpassedThreshold kept when valid
    expect(last.windows).toEqual([
      { name: "seven_day", utilization: 0.63, resetsAt: 1795312800, status: "allowed_warning", surpassedThreshold: 0.5 },
      { name: "five_hour", utilization: 0.2, resetsAt: 1795000000, status: "allowed" },
      { name: "weekly_opus", utilization: 0.5, resetsAt: 1795312800, status: "allowed" },
    ]);
    expect(Object.keys(last).sort()).toEqual(["isUsingOverage", "rateLimitType", "seenAt", "status", "windows"]);
    expect(typeof last.seenAt).toBe("string");
    // paired hello carries the latest one; an unpaired hello carries none
    const h = await hello(b, true);
    expect(h.limits.windows.map((w) => w.name)).toEqual(["seven_day", "five_hour", "weekly_opus"]);
    expect(h.limits.windows[0].utilization).toBe(0.63);
    expect((await hello(b, false)).limits).toBeUndefined();
    // no id or unknown key leaves the bridge, in the turn stream or in hello
    const everything = r.text + JSON.stringify(h);
    for (const leak of ["LEAK", "uuid", "session_id", "overageDisabledReason", "secret", "bad name"]) expect(everything).not.toContain(leak);
  });
  it("the kept reading survives into the next turn's hello (any turn, any session)", async () => {
    const b = await start();
    await turn(b, "RATELIMITS");
    await turn(b, "plain turn without limits");
    expect((await hello(b, true)).limits.windows[0].utilization).toBe(0.63);
  });
});
