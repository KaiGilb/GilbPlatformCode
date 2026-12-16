/**
 * The proxy of the in-process push (Step.WinInProcessPush): which proxy a URL goes through, and an HTTP CONNECT tunnel to the target.
 * WHY its own: Node's own http and https never read HTTP(S)_PROXY, and git did (the bridge hands git the four PUSH_PROXY_NAMES). A proxy URL may hold a password: it is
 * used only for the Proxy-Authorization header and appears in no error text.
 */
import net from "node:net";
import { WinPushFail } from "./fail.js";

/** The settings the push reads (the bridge's PUSH_PROXY_NAMES); nothing else of the environment. */
type ProxyEnv = Readonly<Record<string, string>> | undefined;
const HEADER_MAX = 16 * 1024;

/** The first of `names` that holds a value. */
function firstOf(env: ProxyEnv, names: string[]): string | undefined {
  for (const n of names) if (env?.[n] !== undefined && env[n] !== "") return env[n];
  return undefined;
}

/**
 * True when NO_PROXY names the host: "*", the host itself, or a domain it ends with (a leading dot or "*." is allowed). ASSUMPTION: this is curl's rule as remembered, not measured.
 *
 * @param {string} host - The target host name
 * @param {string | undefined} list - The NO_PROXY value (comma separated)
 * @returns {boolean} Whether the host goes direct
 */
function bypassed(host: string, list: string | undefined): boolean {
  const h = host.toLowerCase();
  return (list ?? "").split(",").map((e) => e.trim().toLowerCase().replace(/^\*?\./, "")).some((e) => e === "*" || (e !== "" && (h === e || h.endsWith(`.${e}`))));
}

/**
 * The proxy a request to `target` goes through, or undefined for a direct request. Lowercase names are read before upper case (ASSUMPTION: curl's order, not measured).
 * Throws a WinPushFail (unknown, no retry, no value in its text) when the setting is not an http address: an https proxy is not supported.
 *
 * @param {URL} target - The URL of the request
 * @param {ProxyEnv} env - The settings the bridge read at start
 * @returns {URL | undefined} The proxy URL
 */
export function proxyFor(target: URL, env: ProxyEnv): URL | undefined {
  const raw = firstOf(env, ["https_proxy", "HTTPS_PROXY"]);
  if (raw === undefined || bypassed(target.hostname, firstOf(env, ["no_proxy", "NO_PROXY"]))) return undefined;
  let proxy: URL | undefined;
  try {
    proxy = new URL(raw.includes("://") ? raw : `http://${raw}`);
  } catch {
    // dropped on purpose: the setting's text is never repeated (it may hold a password); the error below says only that it is not usable
    proxy = undefined;
  }
  if (!proxy || proxy.protocol !== "http:" || proxy.hostname === "") throw new WinPushFail("unknown", false, "The proxy setting is not an http address, so nothing was pushed.");
  return proxy;
}

/**
 * Opens a TCP connection to the proxy and asks it for a tunnel to host:port. The returned socket is connected to the target; the caller speaks TLS (or, for a test, http) over it.
 *
 * @param {URL} proxy - From proxyFor
 * @param {string} host - The target host (from a parsed URL, so no space or line break)
 * @param {number} port - The target port
 * @param {AbortSignal} signal - The push's time limit; an abort closes the socket
 * @returns {Promise<net.Socket>} The tunnel
 */
export function connectThroughProxy(proxy: URL, host: string, port: number, signal: AbortSignal): Promise<net.Socket> {
  return new Promise((resolve, reject) => {
    const user = decodeURIComponent(proxy.username);
    const pass = decodeURIComponent(proxy.password);
    if (/[\r\n]/.test(user + pass)) return reject(new WinPushFail("unknown", false, "The proxy login holds a line break, so nothing was pushed."));
    if (signal.aborted) return reject(new WinPushFail("network", true, "The push was stopped.", true));
    const sock = net.connect({ host: proxy.hostname.replace(/^\[|\]$/g, ""), port: Number(proxy.port || 80) });
    let head = Buffer.alloc(0);
    const end = (e: WinPushFail) => {
      signal.removeEventListener("abort", onAbort);
      sock.destroy();
      reject(e);
    };
    const onAbort = () => end(new WinPushFail("network", true, "The push was stopped.", true));
    signal.addEventListener("abort", onAbort, { once: true });
    sock.once("error", (e: NodeJS.ErrnoException) => end(new WinPushFail("network", true, `The proxy could not be reached (${e.code ?? "error"}).`)));
    sock.once("connect", () => {
      const auth = user !== "" || pass !== "" ? `Proxy-Authorization: Basic ${Buffer.from(`${user}:${pass}`, "utf8").toString("base64")}\r\n` : "";
      sock.write(`CONNECT ${host}:${port} HTTP/1.1\r\nHost: ${host}:${port}\r\n${auth}\r\n`);
    });
    const onData = (chunk: Buffer) => {
      head = Buffer.concat([head, chunk]);
      const at = head.indexOf("\r\n\r\n");
      if (at < 0) return head.length > HEADER_MAX ? end(new WinPushFail("unknown", false, "The proxy answer has no end of header.")) : undefined;
      sock.off("data", onData);
      signal.removeEventListener("abort", onAbort);
      const status = /^HTTP\/1\.[01] (\d{3})/.exec(head.subarray(0, at).toString("latin1"))?.[1];
      if (status !== "200") return end(new WinPushFail(status !== undefined && status.startsWith("5") ? "network" : "unknown", status !== undefined && status.startsWith("5"), `The proxy refused the tunnel (${status ?? "no status"}).`));
      // Nothing after the header is kept: the target speaks only after the client has (TLS and http both), so no byte of it can be in this packet.
      sock.removeAllListeners("error");
      // dropped on purpose: once the tunnel is handed over, the request that uses it reports a failed socket
      sock.on("error", () => {});
      resolve(sock);
    };
    sock.on("data", onData);
  });
}
