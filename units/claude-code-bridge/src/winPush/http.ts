/**
 * The http side of the in-process push (Step.WinInProcessPush, PR2): GET info/refs, and POST git-receive-pack with a body made of a few bytes and a file.
 * Only node:https (and node:http for 127.0.0.1 and ::1, a test's loopback). TLS is never switched off: no certificate-check option is set and no environment switch is read here.
 * Every answer is judged where it enters: the status, the redirect (refused, never followed), the content type, the size. The token is only in the Authorization header string
 * the caller passes in; it goes to the one request and into no error text.
 */
import fs from "node:fs";
import http from "node:http";
import https from "node:https";
import tls from "node:tls";
import { WinPushFail } from "./fail.js";
import { connectThroughProxy, proxyFor } from "./proxy.js";
import { needContentType, parseAdvertisement } from "./wire.js";
import type { Advertisement } from "./wire.js";

/** What the caller gives every request. */
export interface HttpCtx {
  /** The push URL (pushRemoteUrl): https, or http on 127.0.0.1 or ::1 for a test. Nothing else is accepted. */
  baseUrl: string;
  /** The whole Authorization header value. Kept in this call only. */
  authorization: string;
  /** The push's time limit: an abort ends the request, the tunnel and the socket. */
  signal: AbortSignal;
  /** The proxy settings the bridge read at start (PUSH_PROXY_NAMES only). */
  proxy?: Readonly<Record<string, string>> | undefined;
}
/** The most of an info/refs answer that is read. ASSUMPTION (the brief's): a real list of refs is far smaller. */
export const ADVERT_MAX_BYTES = 16 * 1024 * 1024;
/** The most of a receive-pack answer that is read. ASSUMPTION (the brief's). */
export const RESULT_MAX_BYTES = 1024 * 1024;
const AGENT_HEADER = "gilb-claude-code-bridge";
const RESULT_TYPE = "application/x-git-receive-pack-result";
/** Node's names for a certificate the system does not trust: a retry cannot help, and TLS stays on. */
const CERT_CODES = /^(CERT_|DEPTH_ZERO_|UNABLE_TO_|SELF_SIGNED_|ERR_TLS_CERT|HOSTNAME_MISMATCH)/;
const stopped = () => new WinPushFail("network", true, "The push was stopped.", true);

/** The URL of the push, checked: https, or http on this computer's own address; no login, query or fragment in it. */
function parseBase(baseUrl: string): URL {
  let u: URL | undefined;
  try {
    u = new URL(baseUrl);
  } catch {
    // dropped on purpose: the text is not repeated
    u = undefined;
  }
  const loopback = u !== undefined && u.protocol === "http:" && (u.hostname === "127.0.0.1" || u.hostname === "[::1]");
  if (!u || (u.protocol !== "https:" && !loopback) || u.username !== "" || u.password !== "" || u.search !== "" || u.hash !== "") {
    throw new WinPushFail("unknown", false, "The push address is not an https address, so nothing was pushed.");
  }
  // The token is only ever for GitHub: this module pins the host itself, so a wrong URL from a caller can never carry it elsewhere (security review M2, 2026-12-15).
  if (u.protocol === "https:" && u.hostname !== "github.com") throw new WinPushFail("unknown", false, "The push address is not on github.com, so nothing was pushed.");
  return u;
}

/** The class of a status that is not 200. */
function statusFail(status: number): WinPushFail {
  const said = `The server answered ${status}.`;
  if (status === 401 || status === 403) return new WinPushFail("auth", false, said);
  if (status === 404) return new WinPushFail("link-broken", false, said);
  if (status === 413) return new WinPushFail("too-large", false, said);
  if (status === 429) return new WinPushFail("rate-limited", true, said);
  if (status >= 500) return new WinPushFail("network", true, said);
  return new WinPushFail("unknown", false, said);
}

/** The class of a socket error: a certificate Node does not trust is no retry; any other is the network. Only the error CODE is quoted, never its message. */
function errorFail(e: unknown, signal: AbortSignal): WinPushFail {
  if (e instanceof WinPushFail) return e;
  if (signal.aborted) return stopped();
  const code = String((e as NodeJS.ErrnoException | undefined)?.code ?? "error");
  return CERT_CODES.test(code) ? new WinPushFail("unknown", false, `The server's certificate is not trusted (${code}).`) : new WinPushFail("network", true, `The server could not be reached (${code}).`);
}

interface Send {
  method: "GET" | "POST";
  path: string;
  headers: Record<string, string>;
  maxBytes: number;
  /** POST: the bytes before the file, and the file (path and size) that follows. */
  body?: { head: Buffer; file?: { path: string; size: number } } | undefined;
}

/** One request, one answer: the 200 body (at most `maxBytes`) and its content type. */
async function send(ctx: HttpCtx, o: Send): Promise<{ contentType: string | undefined; body: Buffer }> {
  const base = parseBase(ctx.baseUrl);
  const url = new URL(`${base.href.replace(/\/+$/, "")}${o.path}`);
  const port = Number(url.port || (url.protocol === "https:" ? 443 : 80));
  const host = url.hostname.replace(/^\[|\]$/g, "");
  // An already aborted signal needs no check here: node refuses to start the request and errorFail reports it as stopped.
  const proxy = proxyFor(url, ctx.proxy);
  const tunnel = proxy ? await connectThroughProxy(proxy, host, port, ctx.signal) : undefined;
  const length = o.body === undefined ? undefined : o.body.head.length + (o.body.file?.size ?? 0);
  const headers: Record<string, string> = { authorization: ctx.authorization, "user-agent": AGENT_HEADER, ...o.headers, ...(length !== undefined ? { "content-length": String(length) } : {}) };
  return new Promise((resolve, reject) => {
    let file: fs.ReadStream | undefined;
    const fail = (e: unknown) => {
      file?.destroy();
      reject(errorFail(e, ctx.signal));
    };
    // `createConnection` hands the request the tunnel (wrapped in TLS for https); without a proxy a fresh agent opens the socket.
    const connection = tunnel ? { createConnection: () => (url.protocol === "https:" ? tls.connect({ socket: tunnel, servername: host, rejectUnauthorized: true }) : tunnel) } : { agent: false as const };
    // rejectUnauthorized is set to true on purpose: left out, Node's TLS environment switch (set to 0 in the bridge's own environment) would turn certificate checks off (security review M1, 2026-12-15).
    const req = (url.protocol === "https:" ? https : http).request({ method: o.method, hostname: host, port, path: url.pathname + url.search, headers, signal: ctx.signal, ...(url.protocol === "https:" ? { rejectUnauthorized: true } : {}), ...connection });
    // `on`, not `once`: a request ended by our own destroy may still report an error, and that must not reach the process as unhandled.
    req.on("error", fail);
    req.once("response", (res) => {
      const status = res.statusCode ?? 0;
      const refuse = (e: WinPushFail) => {
        res.destroy();
        fail(e);
      };
      // A redirect is never followed: it would carry the token to a place the URL rule never checked. The Location is not read.
      if (status >= 300 && status < 400) return refuse(new WinPushFail("unknown", false, "redirect refused"));
      if (status !== 200) return refuse(statusFail(status));
      const chunks: Buffer[] = [];
      let total = 0;
      let done = false;
      res.on("data", (c: Buffer) => {
        total += c.length;
        if (total > o.maxBytes) return refuse(new WinPushFail("unknown", false, `The server's answer is longer than ${o.maxBytes} bytes.`));
        chunks.push(c);
      });
      res.once("end", () => {
        done = true;
        resolve({ contentType: res.headers["content-type"], body: Buffer.concat(chunks) });
      });
      res.on("error", fail);
      res.once("close", () => done || fail(new WinPushFail("network", true, "The connection closed before the answer was complete.")));
    });
    if (o.body === undefined) return void req.end();
    req.write(o.body.head);
    if (o.body.file === undefined) return void req.end();
    file = fs.createReadStream(o.body.file.path);
    file.on("error", () => fail(new WinPushFail("unknown", false, "The pack file could not be read.")));
    file.pipe(req);
  });
}

/**
 * GET <base>/info/refs?service=git-receive-pack, with the Authorization header set here, and the answer parsed (parseAdvertisement).
 * Throws a WinPushFail for the status, a redirect, an answer over ADVERT_MAX_BYTES, the network, the time limit; a WinPushWireError for an answer that is not git's.
 *
 * @param {HttpCtx} ctx - The URL, the header value, the time limit and the proxy settings
 * @param {number} maxBytes - The answer's size limit (default ADVERT_MAX_BYTES; a test passes a small one)
 * @returns {Promise<Advertisement>} The server's branches and capabilities
 */
export async function getAdvertisement(ctx: HttpCtx, maxBytes: number = ADVERT_MAX_BYTES): Promise<Advertisement> {
  const r = await send(ctx, { method: "GET", path: "/info/refs?service=git-receive-pack", headers: { accept: "application/x-git-receive-pack-advertisement" }, maxBytes });
  return parseAdvertisement({ contentType: r.contentType, body: r.body });
}

/**
 * POST <base>/git-receive-pack with `head` (the command and flush) and then the pack file, with a Content-Length that is known before the first byte is sent.
 * Throws as getAdvertisement does, and a WinPushWireError when the answer's content type is not git's result.
 *
 * @param {HttpCtx} ctx - As for getAdvertisement
 * @param {{ head: Buffer; file?: { path: string; size: number } }} body - The bytes before the file, and the file when there is one
 * @param {number} maxBytes - The answer's size limit (default RESULT_MAX_BYTES)
 * @returns {Promise<Buffer>} The answer's body (side-band data: give it to parseSideBand)
 */
export async function postReceivePack(ctx: HttpCtx, body: { head: Buffer; file?: { path: string; size: number } }, maxBytes: number = RESULT_MAX_BYTES): Promise<Buffer> {
  const r = await send(ctx, { method: "POST", path: "/git-receive-pack", headers: { "content-type": "application/x-git-receive-pack-request", accept: RESULT_TYPE }, maxBytes, body });
  needContentType(r.contentType, RESULT_TYPE);
  return r.body;
}
