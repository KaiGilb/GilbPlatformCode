/**
 * The wire words of git's smart-http push (receive-pack), parsed and written at the edge.
 * Step.WinInProcessPush, PR1: pkt-line, the info/refs advertisement, side-band and report-status. No network and no process here: bytes in, typed values out.
 * WHY at the edge (Rule_Code_fail-loud.Edge): every byte below comes from a server, so each parser fails with an error that names the field it could not read.
 */

/** An answer a parser refused. `field` names the part of the answer that was wrong (the error text starts with it too). */
export class WinPushWireError extends Error {
  readonly field: string;
  constructor(field: string, problem: string) {
    super(`${field}: ${problem}`);
    this.name = "WinPushWireError";
    this.field = field;
  }
}

/** 40 zeros: the "old" of a branch that does not exist yet (an empty remote, or a new branch). */
export const ZERO_SHA = "0".repeat(40);
const SHA = /^[0-9a-f]{40}$/;
/** refs/heads/ and then only letters, digits, dot, dash, underscore and slash: no quote, space, semicolon or control character can pass. */
const BRANCH_REF = /^refs\/heads\/[A-Za-z0-9._/-]{1,200}$/;
const AGENT = /^[A-Za-z0-9._/-]{1,64}$/;
/** The largest pkt-line git writes: 4 length characters and 65516 bytes of data. */
const PKT_MAX = 65520;
const SERVICE_LINE = "# service=git-receive-pack\n";
const ADVERT_TYPE = "application/x-git-receive-pack-advertisement";
/** The only capabilities this client sends, and so the ones the server must have advertised. */
const WANTED_CAPS = ["report-status", "side-band-64k"] as const;

/** One pkt-line: a flush ("0000") or a data line. */
export type Pkt = { flush: true } | { flush?: false; data: Buffer };

/** The text of an outside value that is safe to put in an error: printable ASCII only, short. */
function shown(v: string): string {
  return JSON.stringify(v.replace(/[^\x20-\x7e]/g, "?").slice(0, 60));
}

/**
 * True when `sha` is exactly 40 lowercase hex characters.
 *
 * @param {unknown} sha - A value to test
 * @returns {boolean} Whether it may go to git's stdin or into a command line
 */
export function isSha(sha: unknown): sha is string {
  return typeof sha === "string" && SHA.test(sha);
}

/** Throws (naming `field`) unless `sha` is 40 lowercase hex: an option line such as "--all" must never reach git's stdin. */
function needSha(field: string, sha: unknown): string {
  if (!isSha(sha)) throw new WinPushWireError(field, `is not 40 lowercase hex characters (${typeof sha === "string" ? shown(sha) : typeof sha})`);
  return sha;
}

/** Throws (naming `field`) unless `ref` is refs/heads/ plus safe characters, with no "..", no "//" and no ending in "/", "." or ".lock". */
function needBranchRef(field: string, ref: unknown): string {
  if (typeof ref !== "string" || !BRANCH_REF.test(ref) || ref.includes("..") || ref.includes("//") || /(?:\/|\.|\.lock)$/.test(ref)) {
    throw new WinPushWireError(field, `is not refs/heads/ plus safe characters (${typeof ref === "string" ? shown(ref) : typeof ref})`);
  }
  return ref;
}

/**
 * Throws, naming the field "content-type", unless the Content-Type header value is `want` (a parameter such as charset and the letter case do not count).
 * A sign-in page or a proxy answer in place of git's answer is the usual cause.
 *
 * @param {string | undefined} got - The header value, or undefined when there was none
 * @param {string} want - The media type the answer must have
 * @returns {void}
 */
export function needContentType(got: string | undefined, want: string): void {
  if ((got ?? "").split(";")[0]?.trim().toLowerCase() !== want) throw new WinPushWireError("content-type", `is not ${want} (got ${shown(got ?? "")}); a sign-in page or a proxy answer is the usual cause`);
}

/**
 * One pkt-line: four hex characters for the length (including themselves), then the data.
 *
 * @param {Buffer | string} data - The line's data (at most 65516 bytes)
 * @returns {Buffer} The encoded line
 */
export function encodePkt(data: Buffer | string): Buffer {
  const body = typeof data === "string" ? Buffer.from(data, "utf8") : data;
  if (body.length + 4 > PKT_MAX) throw new WinPushWireError("pkt-line", `data of ${body.length} bytes is longer than ${PKT_MAX - 4}`);
  return Buffer.concat([Buffer.from((body.length + 4).toString(16).padStart(4, "0"), "latin1"), body]);
}

/** The flush packet. */
export const FLUSH_PKT = Buffer.from("0000", "latin1");

/**
 * Splits a body into pkt-lines. Throws, naming `field`, for a length that is not 4 hex characters, is 1 to 3 (delim and end packets are protocol v2, never asked for here),
 * or runs past the end of the body.
 *
 * @param {Buffer} buf - The whole body
 * @param {string} field - The part of the answer this body is, for the error text
 * @returns {Pkt[]} The lines in order
 */
export function decodePkts(buf: Buffer, field: string): Pkt[] {
  const out: Pkt[] = [];
  let i = 0;
  while (i < buf.length) {
    const head = buf.subarray(i, i + 4).toString("latin1");
    if (!/^[0-9a-f]{4}$/.test(head)) throw new WinPushWireError(field, `pkt-line length at byte ${i} is not 4 hex characters`);
    const len = parseInt(head, 16);
    if (len === 0) {
      out.push({ flush: true });
      i += 4;
      continue;
    }
    if (len < 4) throw new WinPushWireError(field, `pkt-line length ${len} at byte ${i} is not a flush or a data line`);
    if (i + len > buf.length) throw new WinPushWireError(field, `pkt-line at byte ${i} says ${len} bytes but the body ends sooner`);
    out.push({ data: buf.subarray(i + 4, i + len) });
    i += len;
  }
  return out;
}

/** The text of a data line without its one final line feed. */
function lineText(p: Buffer): string {
  const t = p.toString("utf8");
  return t.endsWith("\n") ? t.slice(0, -1) : t;
}

/** What the server's info/refs said: the branches it holds (ref name to commit id) and its capabilities. */
export interface Advertisement {
  /** Only refs/heads/ names that pass the ref rule; tags, pull refs and others are not needed and are left out. */
  refs: Map<string, string>;
  capabilities: string[];
}

/**
 * Reads the answer to GET info/refs?service=git-receive-pack. An empty remote lists no refs, only "<40 zeros> capabilities^{}" and the capabilities: that is no refs, not an error.
 * Fails loud (a login page is the usual cause of the first two): the content type, the "# service=git-receive-pack" line, a line's id or ref, the capabilities.
 * Refuses object-format=sha256 (GitHub does not take it) and a server without report-status or side-band-64k (the only ones this client sends).
 *
 * @param {{ contentType: string | undefined; body: Buffer }} r - The Content-Type header value and the body
 * @returns {Advertisement} The branches and capabilities
 */
export function parseAdvertisement(r: { contentType: string | undefined; body: Buffer }): Advertisement {
  needContentType(r.contentType, ADVERT_TYPE);
  const pkts = decodePkts(r.body, "info/refs");
  const first = pkts[0];
  if (!first || first.flush || first.data.toString("utf8") !== SERVICE_LINE) throw new WinPushWireError("service line", `the body does not start with "${SERVICE_LINE.trim()}"`);
  if (pkts[1]?.flush !== true) throw new WinPushWireError("service line", "is not followed by a flush");
  const refs = new Map<string, string>();
  let capabilities: string[] | undefined;
  let ended = false;
  for (const p of pkts.slice(2)) {
    if (p.flush) {
      ended = true;
      break;
    }
    const text = lineText(p.data);
    const nul = text.indexOf("\0");
    const entry = nul < 0 ? text : text.slice(0, nul);
    if (capabilities === undefined) {
      if (nul < 0) throw new WinPushWireError("capabilities", "the first ref line has none");
      capabilities = text.slice(nul + 1).split(" ").filter((c) => c !== "");
    }
    const space = entry.indexOf(" ");
    const sha = space < 0 ? "" : entry.slice(0, space);
    const ref = space < 0 ? "" : entry.slice(space + 1);
    if (!isSha(sha)) throw new WinPushWireError("ref id", `is not 40 lowercase hex characters (${shown(sha)})`);
    // The empty-remote line ("<40 zeros> capabilities^{}") is no branch, so this filter leaves it out too.
    if (BRANCH_REF.test(ref)) refs.set(ref, sha);
  }
  if (!ended) throw new WinPushWireError("info/refs", "the list of refs does not end with a flush");
  if (capabilities === undefined) throw new WinPushWireError("capabilities", "the server sent no ref line, so no capabilities");
  const format = capabilities.find((c) => c.startsWith("object-format="));
  if (format !== undefined && format !== "object-format=sha1") throw new WinPushWireError("object-format", `the server uses ${shown(format)}, not sha1; this client pushes SHA-1 history only`);
  for (const want of WANTED_CAPS) if (!capabilities.includes(want)) throw new WinPushWireError("capabilities", `the server did not advertise ${want}`);
  return { refs, capabilities };
}

/**
 * The command and the flush that start a receive-pack request (the pack follows). One ref, never a delete: `newSha` must be a real id, `oldSha` is ZERO_SHA for a new branch.
 * Sends only the capabilities parseAdvertisement checked, and an agent name.
 *
 * @param {{ oldSha: string; newSha: string; ref: string; agent: string }} c - Both ids (40 lowercase hex), the branch ref and the agent name
 * @returns {Buffer} "<old> <new> <ref>\0 report-status side-band-64k agent=<agent>" as a pkt-line, then a flush
 */
export function encodeUpdateCommand(c: { oldSha: string; newSha: string; ref: string; agent: string }): Buffer {
  needSha("old id", c.oldSha);
  needSha("new id", c.newSha);
  if (c.newSha === ZERO_SHA) throw new WinPushWireError("new id", "is all zeros, which would delete the branch");
  needBranchRef("ref", c.ref);
  if (!AGENT.test(c.agent)) throw new WinPushWireError("agent", "is not letters, digits, dot, dash, underscore and slash");
  return Buffer.concat([encodePkt(`${c.oldSha} ${c.newSha} ${c.ref}\0 ${WANTED_CAPS.join(" ")} agent=${c.agent}`), FLUSH_PKT]);
}

/**
 * What goes to `git pack-objects --revs` on stdin: "<new>\n", and "^<old>\n" when the remote's tip is known. LF only: a CR gives "bad revision '<sha>?'" (REAL, Git for Windows 2.56.1).
 * Both ids are checked here, so an option line such as "--all" never reaches git.
 *
 * @param {string} newSha - The commit to push (40 lowercase hex)
 * @param {string | undefined} oldSha - The remote tip to leave out (40 lowercase hex), or undefined for a new branch
 * @returns {string} The stdin text
 */
export function revsInput(newSha: string, oldSha: string | undefined): string {
  needSha("new id", newSha);
  return `${newSha}\n${oldSha === undefined ? "" : `^${needSha("old id", oldSha)}\n`}`;
}

/** What the server's answer carried, split by band. */
export interface SideBand {
  /** Band 1: the report-status bytes. */
  data: Buffer;
  /** Band 2: the server's progress text. */
  progress: string;
  /** Band 3: a fatal error text; undefined when there was none. */
  fatal: string | undefined;
}

/**
 * Splits a side-band-64k answer by band: 1 is data, 2 is progress text, 3 is a fatal error. Anything else, or a line without its band byte, fails loud.
 *
 * @param {Buffer} body - The receive-pack answer
 * @returns {SideBand} The three streams
 */
export function parseSideBand(body: Buffer): SideBand {
  const data: Buffer[] = [];
  let progress = "";
  let fatal: string | undefined;
  for (const p of decodePkts(body, "side-band")) {
    if (p.flush) break;
    const band = p.data[0];
    if (band === undefined) throw new WinPushWireError("side-band", "a line has no band byte");
    const rest = p.data.subarray(1);
    if (band === 1) data.push(rest);
    else if (band === 2) progress += rest.toString("utf8");
    else if (band === 3) fatal = (fatal ?? "") + rest.toString("utf8");
    else throw new WinPushWireError("side-band", `band ${band} is not 1, 2 or 3`);
  }
  return { data: Buffer.concat(data), progress, fatal };
}

/** The server's verdict: how it unpacked, and ok or ng (with its reason) for each ref. */
export interface ReportStatus {
  /** "ok", or the server's words for why it could not unpack. */
  unpack: string;
  refs: { ref: string; ok: boolean; reason?: string }[];
}

/**
 * Reads report-status: "unpack ok" (or "unpack <error>"), then "ok <ref>" or "ng <ref> <reason>" for each ref, then a flush. Fails loud on any other shape.
 *
 * @param {Buffer} data - Band 1 of the answer (see parseSideBand)
 * @returns {ReportStatus} The unpack result and one entry per ref
 */
export function parseReportStatus(data: Buffer): ReportStatus {
  const pkts = decodePkts(data, "report-status");
  const head = pkts[0];
  const unpackLine = head && !head.flush ? lineText(head.data) : "";
  if (!unpackLine.startsWith("unpack ") || unpackLine.length === 7) throw new WinPushWireError("unpack", "the first line is not 'unpack <status>'");
  const refs: ReportStatus["refs"] = [];
  let ended = false;
  for (const p of pkts.slice(1)) {
    if (p.flush) {
      ended = true;
      break;
    }
    const m = /^(ok|ng) (\S+)(?: (.*))?$/s.exec(lineText(p.data));
    if (!m) throw new WinPushWireError("command-status", "a line is neither 'ok <ref>' nor 'ng <ref> <reason>'");
    const ref = m[2] ?? "";
    refs.push(m[1] === "ok" ? { ref, ok: true } : { ref, ok: false, reason: m[3] ?? "" });
  }
  if (!ended) throw new WinPushWireError("command-status", "the list does not end with a flush");
  if (refs.length === 0) throw new WinPushWireError("command-status", "the server reported no ref");
  return { unpack: unpackLine.slice(7), refs };
}
