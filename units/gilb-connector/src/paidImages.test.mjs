// @vitest-environment node
// make_image and credit_left: a connected AI makes images on its person's GilbApp credit, after they said yes.
// Two local doors stand in: the platform (sign-in, vault list, the paid doors) and the vault's own door (the upload).
import { afterEach, describe, expect, it } from "vitest";
import http from "node:http";
import { spawn } from "node:child_process";
import { PassThrough } from "node:stream";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { dollars, startConnector } from "../connector/gilb-connector.mjs";

const HERE = fileURLToPath(new URL(".", import.meta.url));
const CONNECTOR = join(HERE, "..", "connector", "gilb-connector.mjs");
const FAKE_CLAUDE = join(HERE, "fake-claude.mjs");
const FAKE_CODEX = join(HERE, "fake-codex.mjs");
const AI_VAULT = "https://ai.example.test/base";
const PERSON = "https://anna.example.test/vault";
const HOP_A = "0123456789abcdef01234567";
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), randomBytes(64)]);
const JPG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), randomBytes(64)]);
const LINK = "https://gilb" + ".com/app/?credit=add";
const SECRET_TEXT = "RAW-SUPPLIER-TEXT-wavespeed-task-991";

const closers = [];
const dirs = [];
const opened = [];
const children = [];

afterEach(async () => {
  for (const child of children.splice(0)) child.kill("SIGKILL");
  const boxes = opened.splice(0);
  for (const box of boxes) box.session.close();
  await Promise.race([
    Promise.all(boxes.map((box) => box.session.done)),
    new Promise((_, reject) => setTimeout(() => reject(new Error("session did not stop")), 8000)),
  ]);
  for (const box of boxes) {
    box.input.destroy();
    box.output.destroy();
  }
  for (const close of closers.splice(0)) await close();
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function scratch() {
  const dir = mkdtempSync(join(tmpdir(), "gilb-images-"));
  dirs.push(dir);
  return dir;
}

const pause = (ms) => new Promise((done) => setTimeout(done, ms));

function listen(handler) {
  const requests = [];
  const server = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const raw = Buffer.concat(chunks);
    const type = String(req.headers["content-type"] ?? "");
    let body = {};
    if (type.includes("application/x-www-form-urlencoded")) body = Object.fromEntries(new URLSearchParams(raw.toString("utf8")));
    else if (type.includes("json") && raw.length) body = JSON.parse(raw.toString("utf8"));
    const rec = { method: req.method, url: req.url ?? "", headers: req.headers, body, raw };
    requests.push(rec);
    const reply = (await handler(rec)) ?? { status: 404, body: { message: "Route not found", error: "Not Found" } };
    if (reply.hang) return;
    if (reply.bytes) {
      res.writeHead(200, { "content-type": "image/png" });
      res.end(reply.bytes);
      return;
    }
    res.writeHead(reply.status ?? 200, { "content-type": "application/json" });
    res.end(JSON.stringify(reply.body ?? {}));
  });
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      closers.push(
        () =>
          new Promise((done) => {
            server.closeAllConnections();
            server.close(() => done());
          }),
      );
      resolve({ origin: `http://127.0.0.1:${port}`, requests });
    });
  });
}

/**
 * A platform with the paid doors of GilbPlatform src/routes/paid-service.ts, and a vault door.
 * `p.on[name]` answers a door instead, once it returns something: mine, quote, use, read, result, saved, upload.
 */
async function platform(set = {}) {
  const p = {
    allowed: true,
    older: false,
    balance: 10_000_000,
    price: 126_000,
    charged: 120_000,
    states: [],
    result: PNG,
    modes: ["read", "write"],
    hopTools: null,
    hopTask: "Do it.",
    uses: new Map(),
    started: 0,
    on: {},
    ...set,
  };
  /** What the vault holds, as GilbPlatform's upload door files it: routes/files.ts (?fileType=) and files/file-store.ts. */
  const stored = [];
  const vault = await listen(async (rec) => {
    const own = await p.on.upload?.(rec);
    if (own) return own;
    const url = new URL(rec.url, "http://vault");
    const mediaType = String(rec.headers["content-type"]).toLowerCase();
    const name = url.searchParams.get("name") ?? "";
    const asked = url.searchParams.get("fileType");
    let type = "t:File";
    if (asked !== null) {
      const local = asked.trim().replace(/^t:/, "");
      if (!mediaType.startsWith("image/") || !["ImageFile", "TypePicture"].includes(local)) return { status: 400, body: { error: "BadRequest" } };
      type = `t:${local}`;
    }
    // Find-or-create on the file's facts (name, media type, bytes, folder, uploader); the type is not one of them.
    const identity = JSON.stringify([name, mediaType, createHash("sha256").update(rec.raw).digest("hex"), url.searchParams.getAll("folder")]);
    const had = stored.find((f) => f.identity === identity);
    const file = had ?? { identity, name, type, entity: `https://files.example.test/base/e/0img${stored.length}` };
    if (!had) stored.push(file);
    return { status: had ? 200 : 201, body: { entity: file.entity, byteSize: rec.raw.length, created: !had } };
  });
  p.stored = stored;
  p.base = `${vault.origin}/base`;
  const view = (use) => ({
    id: use.id,
    request_id: use.request_id,
    service: "svc1",
    state: use.state,
    saved: use.saved,
    price_micros: use.price,
    by_ai: true,
    age_ms: 1,
    charged_micros: use.state === "ready" ? p.charged : null,
    created_at: "2026-12-31T10:00:00.000Z",
  });
  const paid = async (name, rec, id) => {
    if (p.older) return null;
    const own = await p.on[name]?.(rec);
    if (own) return own;
    if (!p.allowed) return { status: 403, body: { error: "ai_not_allowed", message: SECRET_TEXT } };
    const use = id ? [...p.uses.values()].find((u) => u.id === id) : null;
    if (id && !use) return { status: 404, body: { error: "no_use", message: SECRET_TEXT } };
    if (name === "mine") {
      return {
        body: {
          services: [{ id: "svc1", name: "Images", unit: "image", about_price_micros: p.price }],
          balance_micros: p.balance,
          uses: [...p.uses.values()].filter((u) => !u.saved).map(view),
        },
      };
    }
    if (name === "quote") return { body: { price_micros: p.price, balance_micros: p.balance } };
    if (name === "use") {
      let had = p.uses.get(rec.body.request_id);
      if (!had) {
        if (p.price > rec.body.price_micros) return { status: 409, body: { error: "price_changed", price_micros: p.price } };
        if (p.balance < p.price) return { status: 402, body: { error: "too_little", balance_micros: p.balance, price_micros: p.price, message: SECRET_TEXT } };
        had = { id: randomUUID(), request_id: rec.body.request_id, price: p.price, state: p.states.shift() ?? "ready", saved: false };
        p.uses.set(had.request_id, had);
        p.started += 1;
        p.balance -= p.charged;
      }
      return { body: { use: view(had), balance_micros: p.balance } };
    }
    if (name === "read") {
      if (use.state === "working" && p.states.length > 0) use.state = p.states.shift();
      return { body: { use: view(use), balance_micros: p.balance } };
    }
    if (name === "result") return { bytes: p.result };
    if (name === "saved") {
      use.saved = true;
      return { body: { saved: true } };
    }
    return null;
  };
  const identity = await listen(async (rec) => {
    const { url, method } = rec;
    if (url.endsWith("/base/client/register")) return { body: { clientId: "agent-client-images", created: true, confersAuthority: false } };
    if (url.endsWith("/base/oauth/token")) return { body: { access_token: "atk", token_type: "DPoP", expires_in: 300, scope: rec.body.scope } };
    if (url.endsWith("/base/e/first-use")) return { status: 404, body: { error: "not_found" } };
    if (url.endsWith("/context")) {
      const system = `You are the GilbPlatform agent. You talk with one signed-in person. You are the AI ${AI_VAULT}, acting for ${PERSON}. Tools follow.`;
      return { body: { system, tools: [{ name: "run_named_role", description: "Hand off.", inputSchema: { type: "object" } }] } };
    }
    if (url.endsWith("/tool")) {
      if (rec.body.name === "run_named_role" && p.hopTools) {
        return { body: { hop: { id: HOP_A, system: "ROLE", task: p.hopTask, tools: p.hopTools, role: "Agent.Coder", answer: {} } } };
      }
      if (rec.body.name === "hop_done") return { body: { result: "{}" } };
      const vaults = [
        { vaultId: p.base, name: "Shop site", modes: p.modes },
        { vaultId: AI_VAULT, name: "My Claude", modes: ["read", "write"] },
      ];
      return { body: { result: JSON.stringify({ vaults }) } };
    }
    if (method === "GET" && url === "/base/paid/mine") return paid("mine", rec);
    if (method === "POST" && url === "/base/paid/quote") return paid("quote", rec);
    if (method === "POST" && url === "/base/paid/use") return paid("use", rec);
    const m = /^\/base\/paid\/use\/([0-9a-f-]{36})(\/result|\/saved)?$/.exec(url);
    if (m) return paid(m[2] === "/result" ? "result" : m[2] === "/saved" ? "saved" : "read", rec, m[1]);
    return null;
  });
  p.identity = identity;
  p.vault = vault;
  p.seen = (path, method) => identity.requests.filter((r) => r.url.startsWith("/base/paid") && r.url.endsWith(path) && (!method || r.method === method));
  p.useBodies = () => p.seen("/base/paid/use", "POST").map((r) => r.body);
  p.paidCalls = () => identity.requests.filter((r) => r.url.startsWith("/base/paid"));
  return p;
}

const aiEnv = (home, extra = {}) => ({ PATH: process.env.PATH, HOME: home, GILB_HOME: home, GILB_CONNECTOR_HOME: home, ...extra });

function rpcOver(input, output) {
  const pending = new Map();
  let buf = "";
  output.setEncoding("utf8");
  output.on("data", (chunk) => {
    buf += chunk;
    let nl;
    while ((nl = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, nl);
      buf = buf.slice(nl + 1);
      if (!line.trim()) continue;
      const msg = JSON.parse(line);
      pending.get(msg.id)?.(msg);
      pending.delete(msg.id);
    }
  });
  let nextId = 1;
  return (method, params) => {
    const id = nextId++;
    const result = new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`no answer for ${method} #${id}`)), 12000);
      pending.set(id, (msg) => {
        clearTimeout(timer);
        resolve(msg);
      });
    });
    input.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n");
    return result;
  };
}

function connect(p, home, cwd, opts = {}) {
  const input = new PassThrough();
  const output = new PassThrough();
  const session = startConnector({
    input,
    output,
    claudeBin: FAKE_CLAUDE,
    as: "ai",
    origin: p.identity.origin,
    env: aiEnv(home),
    cwd,
    vaults: [p.base],
    parent: null,
    sessionId: null,
    imageWaitMs: 600,
    imagePollMs: 40,
    ...opts,
  });
  opened.push({ session, input, output });
  const request = rpcOver(input, output);
  const tool = async (name, args = {}) => {
    const res = await request("tools/call", { name, arguments: args });
    return { text: res.result.content[0].text, isError: res.result.isError };
  };
  return { session, request, tool, make: (args = {}) => tool("make_image", { ...ASK, ...args }) };
}

const ASK = { words: "A red bicycle by a wall", file: "images/hero.png", agreed_price_usd: 0.13 };

async function setup(set = {}, opts = {}) {
  const p = await platform(set);
  const home = scratch();
  const cwd = scratch();
  return { p, home, cwd, box: connect(p, home, cwd, opts), file: join(cwd, "images", "hero.png") };
}

const notes = (home) => {
  const dir = join(home, "default", "paid-images");
  return existsSync(dir) ? readdirSync(dir).filter((n) => n.endsWith(".json")).map((n) => JSON.parse(readFileSync(join(dir, n), "utf8"))) : [];
};
const order = (p) => [
  ...p.identity.requests.filter((r) => r.url.startsWith("/base/paid")).map((r) => r.url.replace(/[0-9a-f-]{36}/, "id")),
];
/** A refusal or wait before any credit: no use started, no file. */
const nothingSpent = (ctx) => {
  expect(ctx.p.started).toBe(0);
  expect(ctx.p.seen("/base/paid/use", "POST")).toHaveLength(0);
};

describe("make_image", () => {
  it("writes one file here and one in the vault, tells saved after the upload, and says what was used and is left", async () => {
    const ctx = await setup();
    let savedAtUpload;
    ctx.p.on.upload = () => {
      savedAtUpload = ctx.p.seen("/saved").length;
    };
    const res = await ctx.box.make({ shape: "wide" });
    expect(res.isError).toBe(false);
    expect(readFileSync(ctx.file).equals(PNG)).toBe(true);
    expect(ctx.p.vault.requests).toHaveLength(1);
    expect(ctx.p.vault.requests[0].url).toContain("/files?name=hero.png");
    expect(ctx.p.vault.requests[0].headers["content-type"]).toBe("image/png");
    expect(ctx.p.vault.requests[0].raw.equals(PNG)).toBe(true);
    expect(savedAtUpload).toBe(0);
    expect(ctx.p.seen("/saved")).toHaveLength(1);
    expect(order(ctx.p)).toEqual(["/base/paid/mine", "/base/paid/quote", "/base/paid/use", "/base/paid/use/id/result", "/base/paid/use/id/saved", "/base/paid/use/id"]);
    expect(ctx.p.useBodies()[0]).toMatchObject({ app: "gilbapp", service: "svc1", price_micros: 126000, input: { prompt: ASK.words, shape: "wide" } });
    expect(res.text).toContain("Made images/hero.png");
    expect(res.text).toContain(`Shop site (${ctx.p.base})`);
    expect(res.text).toContain("Cost: $0.12.");
    expect(res.text).toContain("Left: $9.88.");
    expect(readdirSync(join(ctx.cwd, "images"))).toEqual(["hero.png"]);
  });

  it("the request id is on disk before the platform is asked, and the words are not kept", async () => {
    const ctx = await setup();
    let onDisk;
    ctx.p.on.use = (rec) => {
      onDisk = notes(ctx.home).map((n) => n.requestId).includes(rec.body.request_id);
    };
    await ctx.box.make();
    expect(onDisk).toBe(true);
    expect(JSON.stringify(notes(ctx.home))).not.toContain("bicycle");
  });

  it('says "about" while the charge is not final', async () => {
    const ctx = await setup({ charged: null });
    const res = await ctx.box.make();
    expect(res.text).toContain("Cost: about $0.13.");
  });

  it("the same call again after it is done gives the same file and no new charge", async () => {
    const ctx = await setup();
    await ctx.box.make();
    const res = await ctx.box.make();
    expect(res.isError).toBe(false);
    expect(res.text).toContain("Made images/hero.png");
    expect(ctx.p.started).toBe(1);
    expect(ctx.p.useBodies()).toHaveLength(1);
    rmSync(ctx.file);
    const gone = await ctx.box.make();
    expect(gone.text).toMatch(/made before and saved in the vault/);
    expect(ctx.p.started).toBe(1);
  });

  it("a slow image: the next call fetches the same one, with no new charge", async () => {
    const ctx = await setup({ states: ["working"] });
    const first = await ctx.box.make();
    expect(first.isError).toBe(false);
    expect(first.text).toMatch(/on its way/);
    expect(first.text).toMatch(/never charged twice/);
    expect(existsSync(ctx.file)).toBe(false);
    ctx.p.states.push("ready");
    const second = await ctx.box.make();
    expect(second.text).toContain("Made images/hero.png");
    expect(ctx.p.started).toBe(1);
    expect(ctx.p.useBodies()).toHaveLength(1);
  });

  it("a lost answer and a restart: the same request id, the same image, one charge", async () => {
    const ctx = await setup();
    // The use starts and the answer never arrives.
    let lose = true;
    ctx.p.on.use = (rec) => {
      if (!lose) return null;
      if (!ctx.p.uses.has(rec.body.request_id)) {
        ctx.p.uses.set(rec.body.request_id, { id: randomUUID(), request_id: rec.body.request_id, price: 126000, state: "ready", saved: false });
        ctx.p.started += 1;
      }
      return { status: 502, body: { message: SECRET_TEXT } };
    };
    const first = await ctx.box.make();
    expect(first.isError).toBe(true);
    expect(first.text).not.toContain(SECRET_TEXT);
    ctx.box.session.close();
    lose = false;
    const again = connect(ctx.p, ctx.home, ctx.cwd);
    const second = await again.make();
    expect(second.text).toContain("Made images/hero.png");
    expect(ctx.p.started).toBe(1);
    expect(new Set(ctx.p.useBodies().map((b) => b.request_id)).size).toBe(1);
  });

  it("killed after the use and before the answer: the same call after the restart gives that image", async () => {
    const ctx = await setup();
    let used;
    const reached = new Promise((done) => (used = done));
    let hang = true;
    ctx.p.on.use = (rec) => {
      if (!hang) return null;
      ctx.p.uses.set(rec.body.request_id, { id: randomUUID(), request_id: rec.body.request_id, price: 126000, state: "ready", saved: false });
      ctx.p.started += 1;
      used();
      return { hang: true };
    };
    const child = spawn(process.execPath, [CONNECTOR, "--origin", ctx.p.identity.origin, "--vault", ctx.p.base], { cwd: ctx.cwd, env: aiEnv(ctx.home), stdio: ["pipe", "pipe", "ignore"] });
    children.push(child);
    const rpc = rpcOver(child.stdin, child.stdout);
    void rpc("tools/call", { name: "make_image", arguments: ASK }).catch(() => undefined);
    await reached;
    child.kill("SIGKILL");
    await new Promise((done) => child.on("close", done));
    hang = false;
    const again = connect(ctx.p, ctx.home, ctx.cwd);
    const res = await again.make();
    expect(res.text).toContain("Made images/hero.png");
    expect(ctx.p.started).toBe(1);
    expect(new Set(ctx.p.useBodies().map((b) => b.request_id)).size).toBe(1);
  });

  it("429 and 503 are waited out and tried again with the same request id", async () => {
    const ctx = await setup();
    const refusals = [
      { status: 429, body: { error: "too_many_running" } },
      { status: 503, body: { error: "busy" } },
    ];
    ctx.p.on.use = () => refusals.shift();
    const res = await ctx.box.make();
    expect(res.text).toContain("Made images/hero.png");
    expect(ctx.p.useBodies()).toHaveLength(3);
    expect(new Set(ctx.p.useBodies().map((b) => b.request_id)).size).toBe(1);
  });

  it("still busy at the end of the time: says so, and the next call keeps the request id", async () => {
    const ctx = await setup();
    let busy = true;
    ctx.p.on.use = () => (busy ? { status: 429, body: { error: "too_many_running", message: SECRET_TEXT } } : null);
    const first = await ctx.box.make();
    expect(first.isError).toBe(true);
    expect(first.text).toMatch(/still on their way/);
    busy = false;
    await ctx.box.make();
    expect(new Set(ctx.p.useBodies().map((b) => b.request_id)).size).toBe(1);
    expect(ctx.p.started).toBe(1);
  });

  it("a failed upload keeps the file, does not tell saved, and the same call tries only the upload", async () => {
    const ctx = await setup();
    let fail = true;
    ctx.p.on.upload = () => (fail ? { status: 500, body: { message: SECRET_TEXT } } : null);
    const first = await ctx.box.make();
    expect(first.isError).toBe(true);
    expect(first.text).toMatch(/could not be saved in the vault/);
    expect(first.text).not.toContain(SECRET_TEXT);
    expect(readFileSync(ctx.file).equals(PNG)).toBe(true);
    expect(ctx.p.seen("/saved")).toHaveLength(0);
    fail = false;
    const second = await ctx.box.make();
    expect(second.isError).toBe(false);
    expect(ctx.p.started).toBe(1);
    expect(ctx.p.useBodies()).toHaveLength(1);
    expect(ctx.p.seen("/result")).toHaveLength(1);
    expect(ctx.p.seen("/saved")).toHaveLength(1);
  });

  it("no vault selected, or one picked by itself: said before any credit", async () => {
    const ctx = await setup({}, { vaults: [] });
    const res = await ctx.box.make();
    expect(res.isError).toBe(true);
    expect(res.text).toMatch(/No vault is selected/);
    expect(ctx.p.paidCalls()).toHaveLength(0);
  });

  it("no Write on the vault: said before any credit", async () => {
    const ctx = await setup({ modes: ["read"] });
    const res = await ctx.box.make();
    expect(res.isError).toBe(true);
    expect(res.text).toMatch(/may not write/);
    expect(ctx.p.paidCalls()).toHaveLength(0);
    expect(existsSync(ctx.file)).toBe(false);
  });

  it.each([
    ["outside the folder", "../hero.png", /outside the project folder/],
    ["outside, written for Windows", "images\\..\\..\\hero.png", /outside the project folder/],
    ["an absolute path elsewhere", join(tmpdir(), "elsewhere-hero.png"), /outside the project folder/],
    ["a Windows drive", "C:\\pictures\\hero.png", process.platform === "win32" ? /outside/ : /outside the project folder/],
    ["a hidden folder", ".secret-dir/hero.png", /hidden/i],
    ["a hidden file", "images/.hero.png", /hidden/i],
    ["a name like a key", "images/api-key.png", /key/],
    ["a Confidential folder", "Confidential/hero.png", /Confidential/],
    ["another ending", "images/hero.gif", /\.png or \.jpg/],
    ["a name Windows reads as a stream", "images/hero.png:x.png", /cannot be used/],
  ])("refuses %s before any credit", async (_name, file, wording) => {
    const ctx = await setup();
    const res = await ctx.box.make({ file });
    expect(res.isError).toBe(true);
    expect(res.text).toMatch(wording);
    expect(ctx.p.paidCalls()).toHaveLength(0);
  });

  it("a Windows path inside the folder is taken", async () => {
    const ctx = await setup();
    const res = await ctx.box.make({ file: "images\\hero.png" });
    expect(res.isError).toBe(false);
    expect(readFileSync(ctx.file).equals(PNG)).toBe(true);
  });

  it.skipIf(process.platform === "win32")("refuses a link on the way, and a link as the file", async () => {
    const ctx = await setup();
    const outside = scratch();
    symlinkSync(outside, join(ctx.cwd, "images"));
    const res = await ctx.box.make();
    expect(res.text).toMatch(/through a link/);
    symlinkSync(join(outside, "x.png"), join(ctx.cwd, "top.png"));
    expect((await ctx.box.make({ file: "top.png" })).text).toMatch(/through a link/);
    expect(readdirSync(outside)).toEqual([]);
    expect(ctx.p.paidCalls()).toHaveLength(0);
  });

  it.skipIf(process.platform === "win32")("checks the folder again right before writing", async () => {
    const ctx = await setup();
    const outside = scratch();
    ctx.p.on.result = () => {
      rmSync(join(ctx.cwd, "images"), { recursive: true });
      symlinkSync(outside, join(ctx.cwd, "images"));
      return null;
    };
    const res = await ctx.box.make();
    expect(res.isError).toBe(true);
    expect(res.text).toMatch(/through a link/);
    expect(readdirSync(outside)).toEqual([]);
  });

  it("never writes over a file: before any credit, and when one appears meanwhile", async () => {
    const ctx = await setup();
    mkdirSync(join(ctx.cwd, "images"));
    writeFileSync(ctx.file, "mine");
    const res = await ctx.box.make();
    expect(res.text).toMatch(/nothing is written over/);
    expect(ctx.p.paidCalls()).toHaveLength(0);
    rmSync(ctx.file);
    ctx.p.on.result = () => {
      writeFileSync(ctx.file, "theirs");
      return null;
    };
    const second = await ctx.box.make();
    expect(second.isError).toBe(true);
    expect(readFileSync(ctx.file, "utf8")).toBe("theirs");
  });

  it("a price 1 cent above the agreed one is taken, 2 cents above is not, and nothing is spent", async () => {
    const one = await setup({ price: 140_000 });
    expect((await one.box.make()).isError).toBe(false);
    const two = await setup({ price: 150_000 });
    const res = await two.box.make();
    expect(res.isError).toBe(true);
    expect(res.text).toContain("now $0.15");
    expect(res.text).toContain("$0.13");
    nothingSpent(two);
    expect(notes(two.home)).toEqual([]);
  });

  it("a price that goes up between the price and the use is asked again, and not paid above the yes", async () => {
    const ctx = await setup();
    ctx.p.on.use = () => {
      ctx.p.price = 200_000;
      return null;
    };
    const res = await ctx.box.make();
    expect(res.text).toContain("now $0.20");
    expect(ctx.p.started).toBe(0);
  });

  it("too little credit: no image, the number made in this folder, and the link", async () => {
    const ctx = await setup({ balance: 200_000 });
    await ctx.box.make();
    const res = await ctx.box.make({ file: "images/two.png" });
    expect(res.isError).toBe(true);
    expect(res.text).toContain("$0.08 left");
    expect(res.text).toContain("Images made in this folder: 1.");
    expect(res.text).toContain(LINK);
    expect(res.text).toContain(`My Claude (${AI_VAULT})`);
    expect(res.text).not.toContain(SECRET_TEXT);
    expect(existsSync(join(ctx.cwd, "images", "two.png"))).toBe(false);
  });

  it("not allowed: no image, this AI's own vault by name, and the link", async () => {
    const ctx = await setup({ allowed: false });
    for (const res of [await ctx.box.make(), await ctx.box.tool("credit_left")]) {
      expect(res.isError).toBe(true);
      expect(res.text).toMatch(/has not allowed this AI/);
      expect(res.text).toContain(`My Claude (${AI_VAULT})`);
      expect(res.text).toContain(LINK);
      expect(res.text).not.toContain(SECRET_TEXT);
    }
    nothingSpent(ctx);
  });

  it("an older platform without the doors: images can't be made, and nothing else breaks", async () => {
    const ctx = await setup({ older: true });
    for (const res of [await ctx.box.make(), await ctx.box.tool("credit_left")]) {
      expect(res.isError).toBe(true);
      expect(res.text).toContain("Images can't be made just now");
    }
    expect((await ctx.box.tool("gilbplatform_whoami")).isError).toBe(false);
    expect((await ctx.box.tool("list_vaults")).isError).toBe(false);
  });

  it("a failed image costs nothing, and the same call makes a new try", async () => {
    const ctx = await setup({ states: ["failed"] });
    const first = await ctx.box.make();
    expect(first.text).toMatch(/costs nothing/);
    expect(notes(ctx.home)).toEqual([]);
    const second = await ctx.box.make();
    expect(second.text).toContain("Made images/hero.png");
  });

  it("saved by GilbApp meanwhile: says where it is, and writes nothing", async () => {
    const ctx = await setup({ states: ["working"] });
    await ctx.box.make();
    const [use] = ctx.p.uses.values();
    Object.assign(use, { state: "ready", saved: true });
    const res = await ctx.box.make();
    expect(res.text).toContain(`Image 2026-12-31 ${use.id.slice(0, 6)}.png (or .jpg)`);
    expect(res.text).toMatch(/person's own vault/);
    expect(existsSync(ctx.file)).toBe(false);
    expect(ctx.p.started).toBe(1);
  });

  it("no longer kept (410): already saved or gone, and no claim that GilbApp saves it", async () => {
    const ctx = await setup();
    ctx.p.on.result = () => ({ status: 410, body: { error: "gone", message: SECRET_TEXT } });
    const res = await ctx.box.make();
    expect(res.text).toContain("This image is already saved or no longer kept");
    expect(res.text).not.toMatch(/GilbApp|own vault/);
    expect(res.text).not.toContain(SECRET_TEXT);
  });

  it("a JPEG asked as .png is not written under the wrong ending, and .jpg fetches it with no new charge", async () => {
    const ctx = await setup({ result: JPG });
    const first = await ctx.box.make();
    expect(first.isError).toBe(true);
    expect(first.text).toContain("ending .jpg");
    expect(existsSync(ctx.file)).toBe(false);
    const second = await ctx.box.make({ file: "images/hero.jpg" });
    expect(second.isError).toBe(false);
    expect(readFileSync(join(ctx.cwd, "images", "hero.jpg")).equals(JPG)).toBe(true);
    expect(ctx.p.started).toBe(1);
  });

  it("bytes that are no picture are not written", async () => {
    const ctx = await setup({ result: Buffer.from(SECRET_TEXT) });
    const res = await ctx.box.make();
    expect(res.isError).toBe(true);
    expect(res.text).not.toContain(SECRET_TEXT);
    expect(existsSync(ctx.file)).toBe(false);
  });

  it("two calls at once for the same file: one image, one charge", async () => {
    const ctx = await setup();
    ctx.p.on.quote = () => pause(100).then(() => null);
    const [a, b] = await Promise.all([ctx.box.make(), ctx.box.make()]);
    expect(a.text).toContain("Made images/hero.png");
    expect(b.text).toContain("Made images/hero.png");
    expect(ctx.p.started).toBe(1);
    expect(ctx.p.useBodies()).toHaveLength(1);
  });

  it("two calls at once, other words, same file: the second spends nothing", async () => {
    const ctx = await setup();
    ctx.p.on.quote = () => pause(100).then(() => null);
    const [a, b] = await Promise.all([ctx.box.make(), ctx.box.make({ words: "A blue one" })]);
    expect([a.isError, b.isError].sort()).toEqual([false, true]);
    expect(ctx.p.started).toBe(1);
  });

  it("two sessions of the connector on one folder: one image, one charge", async () => {
    const ctx = await setup();
    ctx.p.on.quote = () => pause(100).then(() => null);
    // The AI's key is made at the first sign-in: one session makes it before the other starts.
    await ctx.box.tool("gilbplatform_whoami");
    const other = connect(ctx.p, ctx.home, ctx.cwd);
    const [a, b] = await Promise.all([ctx.box.make(), other.make()]);
    expect(a.text).toContain("Made images/hero.png");
    expect(b.text).toContain("Made images/hero.png");
    expect(ctx.p.started).toBe(1);
  });

  it("other words, shape or folder are another request", async () => {
    const ctx = await setup();
    await ctx.box.make();
    await ctx.box.make({ file: "images/b.png" });
    await ctx.box.make({ file: "images/c.png", shape: "tall" });
    const other = connect(ctx.p, ctx.home, scratch());
    await other.make();
    expect(ctx.p.started).toBe(4);
  });
});

describe("what the vault holds", () => {
  it("the image is stored as t:ImageFile, a .png and a .jpg alike", async () => {
    const ctx = await setup();
    await ctx.box.make();
    ctx.p.result = JPG;
    await ctx.box.make({ file: "images/two.jpg", words: "Another" });
    expect(ctx.p.stored.map((f) => [f.name, f.type])).toEqual([
      ["hero.png", "t:ImageFile"],
      ["two.jpg", "t:ImageFile"],
    ]);
  });

  it("gilbplatform_upload_file stays as it was: no fileType", async () => {
    const ctx = await setup();
    writeFileSync(join(ctx.cwd, "own.png"), PNG);
    await ctx.box.tool("gilbplatform_upload_file", { path: "own.png" });
    expect(ctx.p.vault.requests[0].url).not.toContain("fileType");
    expect(ctx.p.stored[0].type).toBe("t:File");
  });

  it("an upload whose answer is lost and is sent again gives one file", async () => {
    const ctx = await setup();
    await ctx.box.make();
    const [note] = notes(ctx.home);
    const dir = join(ctx.home, "default", "paid-images");
    const file = join(dir, readdirSync(dir).find((n) => n.endsWith(".json")));
    delete note.address;
    delete note.vault;
    writeFileSync(file, JSON.stringify(note));
    const res = await ctx.box.make();
    expect(res.isError).toBe(false);
    expect(ctx.p.vault.requests).toHaveLength(2);
    expect(ctx.p.stored).toHaveLength(1);
    expect(res.text).toContain(ctx.p.stored[0].entity);
  });
});

describe("temporary files a killed call left", () => {
  const hex = "0123456789abcdef";
  const left = (ctx, pid, { ageMs = 0, part = `.gilb-image-${hex}.part` } = {}) => {
    const dir = join(ctx.home, "default", "paid-images");
    mkdirSync(dir, { recursive: true });
    mkdirSync(join(ctx.cwd, "old"), { recursive: true });
    const path = join(ctx.cwd, "old", part);
    writeFileSync(path, PNG);
    const marker = join(dir, `${hex}.left`);
    writeFileSync(marker, JSON.stringify({ pid, part: path }));
    const then = new Date(Date.now() - ageMs);
    utimesSync(marker, then, then);
    return { path, marker };
  };
  const DEAD = 2 ** 22 + 12345;

  it("killed while the image is written: the next call takes the part away", async () => {
    const ctx = await setup();
    // A real connector, stopped by SIGKILL between writing the temporary file and giving it its name.
    const shim = join(scratch(), "kill-at-link.cjs");
    writeFileSync(shim, 'const fs = require("node:fs"); fs.linkSync = () => process.kill(process.pid, "SIGKILL"); require("node:module").syncBuiltinESMExports();');
    const child = spawn(process.execPath, ["--require", shim, CONNECTOR, "--origin", ctx.p.identity.origin, "--vault", ctx.p.base], { cwd: ctx.cwd, env: aiEnv(ctx.home), stdio: ["pipe", "pipe", "ignore"] });
    children.push(child);
    void rpcOver(child.stdin, child.stdout)("tools/call", { name: "make_image", arguments: ASK }).catch(() => undefined);
    await new Promise((done) => child.on("close", done));
    expect(readdirSync(join(ctx.cwd, "images")).filter((n) => n.endsWith(".part"))).toHaveLength(1);
    const res = await connect(ctx.p, ctx.home, ctx.cwd).make();
    expect(res.text).toContain("Made images/hero.png");
    expect(readdirSync(join(ctx.cwd, "images"))).toEqual(["hero.png"]);
    expect(readdirSync(join(ctx.home, "default", "paid-images")).filter((n) => !n.endsWith(".json"))).toEqual([]);
  });

  it("an old one is taken away, also while its maker's number is in use", async () => {
    const ctx = await setup();
    const { path, marker } = left(ctx, process.pid, { ageMs: 60_000 });
    await ctx.box.make();
    expect(existsSync(path)).toBe(false);
    expect(existsSync(marker)).toBe(false);
  });

  it("one being written now stays", async () => {
    const ctx = await setup();
    const { path } = left(ctx, process.pid);
    await ctx.box.make();
    expect(existsSync(path)).toBe(true);
  });

  it("a file that is not surely ours stays: no note of it, or a note naming another file", async () => {
    const ctx = await setup();
    const { path } = left(ctx, DEAD, { part: "holiday.png" });
    const lookalike = join(ctx.cwd, "old", ".gilb-image-ffffffffffffffff.part");
    writeFileSync(lookalike, "theirs");
    await ctx.box.make();
    expect(existsSync(path)).toBe(true);
    expect(existsSync(lookalike)).toBe(true);
  });
});

describe("a note that is not right, and a use the platform does not know", () => {
  const spoil = (home, change) => {
    const dir = join(home, "default", "paid-images");
    const file = join(dir, readdirSync(dir).find((n) => n.endsWith(".json")));
    writeFileSync(file, JSON.stringify({ ...JSON.parse(readFileSync(file, "utf8")), ...change }));
  };

  it.each([
    ["useId", { useId: "../../x" }],
    ["useId of another kind", { useId: 7 }],
    ["service", { service: "../../x" }],
    ["missing service form", { service: "" }],
  ])("a note with a wrong %s is broken: nothing is asked", async (_name, change) => {
    const ctx = await setup({ states: ["working"] });
    await ctx.box.make();
    spoil(ctx.home, change);
    const before = ctx.p.identity.requests.filter((r) => r.url.startsWith("/base/paid") || r.url === "/base/x" || r.url === "/x").length;
    const res = await ctx.box.make();
    expect(res.text).toMatch(/cannot be read/);
    expect(ctx.p.identity.requests.filter((r) => r.url.startsWith("/base/paid") || r.url === "/base/x" || r.url === "/x").length).toBe(before);
  });

  it.each([
    ["when read", "read"],
    ["when the bytes are fetched", "result"],
  ])("no_use %s says the platform does not know the image, and not where it is", async (_name, door) => {
    const ctx = await setup({ states: ["working"] });
    await ctx.box.make();
    ctx.p.states.push("ready");
    ctx.p.on[door] = () => ({ status: 404, body: { error: "no_use", message: SECRET_TEXT } });
    const res = await ctx.box.make();
    expect(res.text).toContain("GilbPlatform does not know this image for you now");
    expect(res.text).not.toMatch(/saved|own vault|Image 2026/);
    expect(res.text).not.toContain(SECRET_TEXT);
    expect(ctx.p.started).toBe(1);
    expect(ctx.p.useBodies()).toHaveLength(1);
  });
});

const NOTHING = /[Nn]othing( new)? was (made or )?(spent|charged)/;
const STARTED = /is charged if it is made/;

describe("words about the charge", () => {
  const doors = [
    ["403 not allowed", { status: 403, body: { error: "ai_not_allowed" } }, /has ended this AI's permission/],
    ["404", { status: 404, body: { error: "Not Found" } }, /can't be made just now/],
    ["410", { status: 410, body: { error: "gone" } }, /already saved or no longer kept/],
    ["500", { status: 500, body: { error: "InternalServerError" } }, /did not answer/],
  ];
  const cases = doors.flatMap(([name, reply, words]) => ["read", "result"].flatMap((door) => ["this", "an earlier"].map((when) => [name, door, when, reply, words])));

  it.each(cases)("%s on the %s door, after a start in %s call: started, never 'nothing charged'", async (_name, door, when, reply, words) => {
    const ctx = await setup({ states: door === "read" || when === "an earlier" ? ["working"] : ["ready"] });
    if (when === "an earlier") await ctx.box.make();
    if (door === "result") ctx.p.states.push("ready");
    ctx.p.on[door] = () => reply;
    const res = await ctx.box.make();
    expect(res.text).toMatch(words);
    expect(res.text).toMatch(STARTED);
    expect(res.text).not.toMatch(NOTHING);
    expect(ctx.p.started).toBe(1);
  });

  it("permission ended while waiting: the whole sentence", async () => {
    const ctx = await setup({ states: ["working"] });
    ctx.p.on.read = () => ({ status: 403, body: { error: "ai_not_allowed" } });
    const res = await ctx.box.make();
    expect(res.text).toContain("The person has ended this AI's permission to use their GilbApp credit. The image was started and is charged if it is made. GilbApp saves it in the person's own vault.");
  });

  it("a lost answer to the start: may have been started; then refused in a later call: still not 'nothing'", async () => {
    const ctx = await setup();
    ctx.p.on.use = () => ({ status: 502, body: {} });
    const first = await ctx.box.make();
    expect(first.text).toMatch(STARTED);
    expect(first.text).not.toMatch(NOTHING);
    ctx.p.on.use = () => ({ status: 403, body: { error: "ai_not_allowed" } });
    const second = await ctx.box.make();
    expect(second.text).toMatch(STARTED);
    expect(second.text).not.toMatch(NOTHING);
  });

  it("a lost answer, then too little credit in the same call: the note and the request id stay", async () => {
    const ctx = await setup();
    const replies = [{ status: 502, body: {} }, { status: 402, body: { error: "too_little" } }];
    ctx.p.on.use = () => replies.shift();
    const res = await ctx.box.make();
    expect(res.text).toMatch(STARTED);
    expect(res.text).not.toMatch(NOTHING);
    expect(notes(ctx.home)).toHaveLength(1);
  });

  it("a plain refusal of the start says nothing was charged, also in the next call", async () => {
    const ctx = await setup();
    ctx.p.on.use = () => ({ status: 429, body: { error: "too_many_running" } });
    expect((await ctx.box.make()).text).toMatch(NOTHING);
    ctx.p.allowed = false;
    ctx.p.on.use = undefined;
    const res = await ctx.box.make();
    expect(res.text).toMatch(NOTHING);
    expect(res.text).not.toMatch(STARTED);
  });

  it("every other answer after a start says it too: on its way, a failed upload, a file in the way", async () => {
    const ctx = await setup({ states: ["working"] });
    expect((await ctx.box.make()).text).toMatch(STARTED);
    ctx.p.states.push("ready");
    ctx.p.on.upload = () => ({ status: 500, body: {} });
    expect((await ctx.box.make()).text).toMatch(STARTED);
    writeFileSync(ctx.file, "other");
    const res = await ctx.box.make();
    expect(res.text).toMatch(STARTED);
    expect(res.text).not.toMatch(NOTHING);
  });

  it("not allowed at saved: no advice to call again", async () => {
    const ctx = await setup();
    ctx.p.on.saved = () => ({ status: 403, body: { error: "ai_not_allowed" } });
    const res = await ctx.box.make();
    expect(res.text).toContain("could not be told that it is saved, because the person has ended this AI's permission");
    expect(res.text).not.toMatch(/again/i);
  });

  /** A real connector whose disk or folder misbehaves, by a few lines run before it starts. */
  const shimmed = async (ctx, code) => {
    const shim = join(scratch(), "shim.cjs");
    writeFileSync(shim, `const fs = require("node:fs"); ${code}; require("node:module").syncBuiltinESMExports();`);
    const child = spawn(process.execPath, ["--require", shim, CONNECTOR, "--origin", ctx.p.identity.origin, "--vault", ctx.p.base], { cwd: ctx.cwd, env: aiEnv(ctx.home), stdio: ["pipe", "pipe", "ignore"] });
    children.push(child);
    const res = await rpcOver(child.stdin, child.stdout)("tools/call", { name: "make_image", arguments: ASK });
    return res.result.content[0].text;
  };
  // The note is written by renaming: before the start, again as "asked", and after the start.
  const diskFullFrom = (n) => `let c = 0; const r = fs.renameSync; fs.renameSync = (a, b) => { if (String(b).endsWith(".json") && ++c >= ${n}) throw Object.assign(new Error("ENOSPC: no space left on device, rename '/secret/path'"), { code: "ENOSPC" }); return r(a, b); }`;

  it.each([
    ["before the start", 1, NOTHING],
    ["after the start", 3, STARTED],
  ])("a full disk %s is told in the connector's words", async (_name, n, words) => {
    const ctx = await setup();
    const text = await shimmed(ctx, diskFullFrom(n));
    expect(text).toContain("disk refused (ENOSPC)");
    expect(text).toMatch(words);
    expect(text).not.toMatch(/no space left|secret\/path|rename/);
  });

  it.each([
    ["another file", 'fs.writeFileSync(b, "theirs")'],
    ["a link", "fs.symlinkSync(process.env.HOME + \"/outside.png\", b)"],
  ])("%s put in the image's place is not uploaded", async (_name, put) => {
    const ctx = await setup();
    writeFileSync(join(ctx.home, "outside.png"), PNG);
    const text = await shimmed(ctx, `const l = fs.linkSync; fs.linkSync = (a, b) => { l(a, b); fs.rmSync(b); ${put}; }`);
    expect(text).toContain("is not the picture that was made any more");
    expect(text).toMatch(STARTED);
    expect(ctx.p.vault.requests).toHaveLength(0);
  });
});

describe("credit_left and the tool list", () => {
  it("tells the balance down to the cent, the price up, the images on their way, and spends nothing", async () => {
    const ctx = await setup({ balance: 9_999_999, price: 125_001 });
    ctx.p.uses.set("x", { id: randomUUID(), request_id: "x", price: 125001, state: "working", saved: false });
    const res = await ctx.box.tool("credit_left");
    expect(res.text).toBe("Credit: $9.99. About $0.13 for one image. Images on their way: 1. Nothing was spent.");
    nothingSpent(ctx);
    expect(ctx.p.seen("/quote")).toHaveLength(0);
    expect([dollars(10_000, true), dollars(19_999, false), dollars(-50_000, false)]).toEqual(["$0.01", "$0.01", "-$0.05"]);
  });

  it("an AI gets both tools, and make_image carries the rule of the one question", async () => {
    const ctx = await setup();
    const listed = await ctx.box.request("tools/list", {});
    const make = listed.result.tools.find((t) => t.name === "make_image");
    expect(listed.result.tools.some((t) => t.name === "credit_left")).toBe(true);
    expect(make.description).toContain('"May I use your GilbApp credit to make about 10 images for this product? About $0.13 each. You have $10.00."');
    expect(make.description).toContain("do not ask again for this product");
    expect(make.description).toContain("Only the person's own chat message is a yes");
    expect(make.description).not.toContain("hand-off");
  });

  it("--as me offers neither, and runs neither", async () => {
    const ctx = await setup({}, { as: "me", env: { PATH: process.env.PATH, GILB_COMPUTER: join(HERE, "fake-computer.mjs") } });
    const listed = await ctx.box.request("tools/list", {});
    const names = listed.result.tools.map((t) => t.name);
    expect(names).not.toContain("make_image");
    expect(names).not.toContain("credit_left");
    const res = await ctx.box.make();
    expect(res.isError).toBe(true);
    expect(ctx.p.paidCalls()).toHaveLength(0);
  });
});

describe("inside a hand-off", () => {
  const steps = (kind) =>
    JSON.stringify(
      kind === "claude"
        ? [{ call: { name: "make_image", arguments: ASK } }, { result: "done" }]
        : [{ mcp: { tool: "make_image", args: ASK, noHook: true } }],
    );

  it("Claude Code: the hand-off makes the image in the person's folder, under the same request", async () => {
    const log = join(scratch(), "claude.log");
    const ctx = await setup({ hopTools: [], hopTask: "WEBFLOW" }, {});
    ctx.box.session.close();
    const box = connect(ctx.p, ctx.home, ctx.cwd, {
      env: aiEnv(ctx.home, { FAKE_CLAUDE_LOG: log, FAKE_CLAUDE_WEBFLOW: steps("claude"), GILB_HOP_LOCAL_TOOLS: "0" }),
    });
    await box.tool("run_named_role", { role: "Agent.Coder", task: "one image" });
    expect(readFileSync(log, "utf8")).toContain("Made images/hero.png");
    expect(readFileSync(ctx.file).equals(PNG)).toBe(true);
    const again = await box.make();
    expect(again.text).toContain("Made images/hero.png");
    expect(ctx.p.started).toBe(1);
  }, 20000);

  it("Codex: the same", async () => {
    const log = join(scratch(), "codex.log");
    const ctx = await setup({ hopTools: [], hopTask: "Make it." });
    ctx.box.session.close();
    const box = connect(ctx.p, ctx.home, ctx.cwd, {
      hopCli: "codex",
      codexBin: FAKE_CODEX,
      env: aiEnv(ctx.home, { FAKE_CODEX_LOG: log, FAKE_CODEX_WEBFLOW: steps("codex") }),
    });
    const res = await box.tool("run_named_role", { role: "Agent.Coder", task: "one image" });
    expect(existsSync(ctx.file), res.text).toBe(true);
    expect(ctx.p.started).toBe(1);
  }, 20000);

  it("a hop's own connector without the parent's word offers neither", async () => {
    const ctx = await setup({}, { hopId: HOP_A, turnId: "turn-images-hop", hopTools: [{ name: "read_record", inputSchema: { type: "object" } }] });
    const listed = await ctx.box.request("tools/list", {});
    expect(listed.result.tools.map((t) => t.name)).toEqual(["read_record"]);
  });

  it("a vault the parent picked by itself is not one to make images into", async () => {
    const ctx = await setup({}, {});
    const hop = connect(ctx.p, ctx.home, scratch(), {
      hopId: HOP_A,
      turnId: "turn-images-hop",
      hopTools: [],
      hopImages: { folder: ctx.cwd, person: PERSON, aiVault: AI_VAULT, autoVault: ctx.p.base },
    });
    const res = await hop.make();
    expect(res.text).toMatch(/No vault is selected/);
    const listed = await hop.request("tools/list", {});
    expect(listed.result.tools.find((t) => t.name === "make_image").description).toContain("You are in a hand-off");
    nothingSpent(ctx);
  });
});
