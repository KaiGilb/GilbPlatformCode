// @vitest-environment node
// Step.WinInProcessPush, PR1: the wire parsers of the in-process Windows push. Pure: bytes in, values out; no network, no process, no clock (Rule_Code_testing.OwnData).
// The ref lines and the capability list below are REAL words of `git receive-pack --stateless-rpc --advertise-refs` (git 2.50.1, Apple Git-155, recorded 2026-12-15 in this
// run, on a bare repo made for it). The side-band and report-status bytes are written by hand from git's protocol documents (pack-protocol, side-band): NOT recorded from a
// server here; the recorded ones come with the loopback http-backend tests of PR5.
import { describe, expect, it } from "vitest";
import { decodePkts, encodePkt, encodeUpdateCommand, FLUSH_PKT, parseAdvertisement, parseReportStatus, parseSideBand, revsInput, WinPushWireError, ZERO_SHA } from "./wire.ts";

/** A pkt-line written by hand (not by encodePkt, so a fault in encodePkt cannot hide in the fixture). */
const pkt = (s) => Buffer.from(`${(Buffer.byteLength(s) + 4).toString(16).padStart(4, "0")}${s}`);
const FLUSH = Buffer.from("0000");
const ADVERT_TYPE = "application/x-git-receive-pack-advertisement";
const SHA_A = "67ea3938aa7e451b30f4ebf7a889932c24b802b4"; // REAL: the id of the commit in the recorded advertisement
const SHA_B = "1111111111111111111111111111111111111111";
const CAPS = "report-status report-status-v2 delete-refs side-band-64k quiet atomic ofs-delta object-format=sha1 agent=git/2.50.1-Darwin"; // REAL
const SERVICE = [pkt("# service=git-receive-pack\n"), FLUSH];
const advert = (...lines) => Buffer.concat([...SERVICE, ...lines, FLUSH]);
const ok = (body, contentType = ADVERT_TYPE) => ({ contentType, body });
/** The error a call throws (the test then reads its field). */
const thrown = (fn) => {
  try {
    fn();
  } catch (e) {
    return e;
  }
  throw new Error("expected a throw");
};

describe("pkt-line: encodePkt and decodePkts", () => {
  // Spec: Step.WinInProcessPush — the push request is written as pkt-lines: four hex characters of length (counting themselves), then the data; "0000" is the flush.
  it("writes the length of the whole line, and reads back what it wrote", () => {
    expect(encodePkt("a\n").toString()).toBe("0006a\n");
    expect(FLUSH_PKT.toString()).toBe("0000");
    const back = decodePkts(Buffer.concat([encodePkt("hello"), FLUSH_PKT, encodePkt(Buffer.from([1, 2, 3]))]), "t");
    expect(back.map((p) => (p.flush ? "flush" : p.data.length))).toEqual([5, "flush", 3]);
  });
  // Spec: Step.WinInProcessPush — a body that is not valid pkt-lines fails and names the part of the answer.
  it("fails with the field it was given for a bad length, a length of 1 to 3, and a line that runs past the end", () => {
    // Wrong reading: a length of 0001 (a v2 delimiter) or a short body is skipped or read as data.
    expect(thrown(() => decodePkts(Buffer.from("zzzzabc"), "info/refs")).field).toBe("info/refs");
    expect(thrown(() => decodePkts(Buffer.from("0002"), "side-band")).message).toMatch(/^side-band: pkt-line length 2/);
    expect(thrown(() => decodePkts(Buffer.from("0010abc"), "report-status")).message).toMatch(/^report-status: .*ends sooner/);
  });
  it("refuses data longer than one pkt-line holds", () => {
    expect(thrown(() => encodePkt(Buffer.alloc(65517))).field).toBe("pkt-line");
    expect(encodePkt(Buffer.alloc(65516)).length).toBe(65520);
  });
});

describe("parseAdvertisement", () => {
  // Spec: Step.WinInProcessPush — info/refs: the branches and capabilities of the server are read; only refs/heads/ are kept.
  it("reads branches and capabilities, and leaves tags and other refs out", () => {
    const body = advert(pkt(`${SHA_A} refs/heads/main\0${CAPS}\n`), pkt(`${SHA_B} refs/heads/gilb/sync-2026-12-05\n`), pkt(`${SHA_B} refs/tags/v1\n`), pkt(`${SHA_B} refs/pull/1/head\n`));
    const a = parseAdvertisement(ok(body));
    expect([...a.refs]).toEqual([["refs/heads/main", SHA_A], ["refs/heads/gilb/sync-2026-12-05", SHA_B]]);
    expect(a.capabilities).toContain("side-band-64k");
    expect(a.capabilities).toContain("agent=git/2.50.1-Darwin");
  });
  // Spec: Step.WinInProcessPush S.EmptyRemote — an empty remote lists no refs, only "<40 zeros> capabilities^{}" and the capabilities: that is no refs, not an error.
  it("reads the empty-remote advertisement as no refs", () => {
    // Wrong reading: the zero line is taken as a ref named "capabilities^{}", or refused as a bad shape.
    const a = parseAdvertisement(ok(advert(pkt(`${ZERO_SHA} capabilities^{}\0${CAPS}\n`))));
    expect(a.refs.size).toBe(0);
    expect(a.capabilities).toContain("report-status");
  });
  // Spec: Step.WinInProcessPush — a login page or a proxy answer fails loud, by its content type or by its first line.
  it("names the content type for an HTML sign-in page, and the service line for a right type with a wrong first line", () => {
    // Wrong reading: only the status 200 is looked at, and the page is parsed as refs.
    expect(thrown(() => parseAdvertisement(ok(Buffer.from("<html>sign in</html>"), "text/html; charset=utf-8"))).field).toBe("content-type");
    expect(thrown(() => parseAdvertisement({ contentType: undefined, body: Buffer.alloc(0) })).field).toBe("content-type");
    expect(thrown(() => parseAdvertisement(ok(Buffer.from("<html>sign in</html>")))).field).toBe("info/refs");
    expect(thrown(() => parseAdvertisement(ok(Buffer.concat([pkt("# service=git-upload-pack\n"), FLUSH, pkt(`${SHA_A} refs/heads/main\0${CAPS}\n`), FLUSH])))).field).toBe("service line");
    expect(thrown(() => parseAdvertisement(ok(Buffer.concat([pkt("# service=git-receive-pack\n"), pkt(`${SHA_A} refs/heads/main\0${CAPS}\n`), FLUSH])))).field).toBe("service line");
  });
  it("accepts the content type with a parameter or in capitals", () => {
    const body = advert(pkt(`${ZERO_SHA} capabilities^{}\0${CAPS}\n`));
    expect(parseAdvertisement(ok(body, `${ADVERT_TYPE.toUpperCase()}; charset=utf-8`)).refs.size).toBe(0);
  });
  // Spec: Step.WinInProcessPush — object-format=sha256 is refused, and the error names it.
  it("refuses a sha256 server by the field object-format", () => {
    // Wrong reading: the capability list is searched for "sha1" only, so a missing format passes as sha1 and a sha256 one is sent a SHA-1 pack.
    const e = thrown(() => parseAdvertisement(ok(advert(pkt(`${ZERO_SHA} capabilities^{}\0report-status side-band-64k object-format=sha256\n`)))));
    expect(e).toBeInstanceOf(WinPushWireError);
    expect(e.field).toBe("object-format");
    expect(e.message).toContain("sha256");
  });
  // Spec: Step.WinInProcessPush — only capabilities the server advertised are sent, so a server without report-status or side-band-64k is refused, by name.
  it("names the capability a server lacks", () => {
    const noBand = thrown(() => parseAdvertisement(ok(advert(pkt(`${ZERO_SHA} capabilities^{}\0report-status\n`)))));
    expect(noBand.field).toBe("capabilities");
    expect(noBand.message).toContain("side-band-64k");
    expect(thrown(() => parseAdvertisement(ok(advert(pkt(`${ZERO_SHA} capabilities^{}\0side-band-64k\n`))))).message).toContain("report-status");
  });
  it("names the field for a bad id, a first line without capabilities, no ref line, and a list with no flush", () => {
    expect(thrown(() => parseAdvertisement(ok(advert(pkt(`${SHA_A.toUpperCase()} refs/heads/main\0${CAPS}\n`))))).field).toBe("ref id");
    expect(thrown(() => parseAdvertisement(ok(advert(pkt("nospace\0" + CAPS))))).field).toBe("ref id");
    expect(thrown(() => parseAdvertisement(ok(advert(pkt(`${SHA_A} refs/heads/main\n`))))).field).toBe("capabilities");
    expect(thrown(() => parseAdvertisement(ok(Buffer.concat(SERVICE)))).field).toBe("info/refs");
    expect(thrown(() => parseAdvertisement(ok(Buffer.concat([...SERVICE, FLUSH])))).field).toBe("capabilities");
  });
});

describe("encodeUpdateCommand and revsInput (what is written to the server and to git's stdin)", () => {
  // Spec: Step.WinInProcessPush — the command is "<old> <new> <ref>\0 report-status side-band-64k agent=..." and a flush.
  it("writes the one command with the two capabilities and the agent, then the flush", () => {
    const out = encodeUpdateCommand({ oldSha: ZERO_SHA, newSha: SHA_A, ref: "refs/heads/main", agent: "gilb-bridge/0.10.0" }).toString("latin1");
    const text = `${ZERO_SHA} ${SHA_A} refs/heads/main\0 report-status side-band-64k agent=gilb-bridge/0.10.0`;
    expect(out).toBe(`${(text.length + 4).toString(16).padStart(4, "0")}${text}0000`);
  });
  // Spec: Step.WinInProcessPush — the ids and the ref are checked before they are written: a value with a quote, a semicolon, ../ or an option line is refused, never sent as it is.
  it("refuses an option line, a short or capital id, and a ref with a quote, a semicolon, ../, a space, a line feed or an end that git refuses", () => {
    // Wrong reading: the id is only checked to be a string, and "--all" becomes a line of git's stdin.
    for (const bad of ["--all", SHA_A.toUpperCase(), SHA_A.slice(1), `${SHA_A}\n`, ""]) {
      expect(thrown(() => encodeUpdateCommand({ oldSha: ZERO_SHA, newSha: bad, ref: "refs/heads/main", agent: "a" })).field).toBe("new id");
      expect(thrown(() => encodeUpdateCommand({ oldSha: bad, newSha: SHA_A, ref: "refs/heads/main", agent: "a" })).field).toBe("old id");
      expect(thrown(() => revsInput(bad, undefined)).field).toBe("new id");
      expect(thrown(() => revsInput(SHA_A, bad)).field).toBe("old id");
    }
    for (const bad of ["refs/heads/a'b", "refs/heads/a;b", "refs/heads/../x", "refs/heads/a b", "refs/heads/a\nb", "refs/heads/a//b", "refs/heads/a/", "refs/heads/a.lock", "refs/tags/x", "main", "refs/heads/"]) {
      const e = thrown(() => encodeUpdateCommand({ oldSha: ZERO_SHA, newSha: SHA_A, ref: bad, agent: "a" }));
      expect(e.field).toBe("ref");
    }
    expect(thrown(() => encodeUpdateCommand({ oldSha: ZERO_SHA, newSha: SHA_A, ref: "refs/heads/main", agent: "a b;c" })).field).toBe("agent");
    // A branch of the bridge's own kind passes.
    expect(encodeUpdateCommand({ oldSha: SHA_B, newSha: SHA_A, ref: "refs/heads/gilb/sync-2026-12-05-2", agent: "a" }).length).toBeGreaterThan(100);
  });
  it("refuses a new id of all zeros: that would delete the branch", () => {
    expect(thrown(() => encodeUpdateCommand({ oldSha: SHA_A, newSha: ZERO_SHA, ref: "refs/heads/main", agent: "a" })).message).toContain("delete");
  });
  // Spec: Step.WinInProcessPush — git's stdin gets "<new>\n^<old>\n" with LF only (a CR gives "bad revision '<sha>?'", exit 128, REAL on Git for Windows 2.56.1); an empty remote gets "<new>\n" only.
  it("writes LF only: new then ^old, or new alone for a new branch", () => {
    // Wrong reading: the text is joined with os.EOL, which is CRLF on Windows.
    expect(revsInput(SHA_A, SHA_B)).toBe(`${SHA_A}\n^${SHA_B}\n`);
    expect(revsInput(SHA_A, undefined)).toBe(`${SHA_A}\n`);
    expect(revsInput(SHA_A, SHA_B)).not.toContain("\r");
  });
});

describe("parseSideBand", () => {
  // Spec: Step.WinInProcessPush — the answer is side-band-64k: band 1 is the report, band 2 progress text, band 3 a fatal error.
  it("splits the bands, and joins band 1 across lines", () => {
    // Wrong reading: the band byte is kept in the data, or only the first band-1 line is read.
    const body = Buffer.concat([pkt("\x02unpacking\n"), pkt("\x01abc"), pkt("\x01def"), pkt("\x03fatal: out of space\n"), FLUSH]);
    const s = parseSideBand(body);
    expect(s.data.toString()).toBe("abcdef");
    expect(s.progress).toBe("unpacking\n");
    expect(s.fatal).toBe("fatal: out of space\n");
    expect(parseSideBand(Buffer.concat([pkt("\x01x"), FLUSH])).fatal).toBeUndefined();
  });
  it("names the field for an unknown band, a line without a band byte, and a bad length", () => {
    expect(thrown(() => parseSideBand(Buffer.concat([pkt("\x07x"), FLUSH]))).field).toBe("side-band");
    expect(thrown(() => parseSideBand(Buffer.from("0004"))).field).toBe("side-band");
    expect(thrown(() => parseSideBand(Buffer.from("00zz"))).field).toBe("side-band");
  });
});

describe("parseReportStatus", () => {
  const status = (...lines) => Buffer.concat([...lines.map((l) => pkt(l)), FLUSH]);
  // Spec: Step.WinInProcessPush — report-status: "unpack ok", then ok or ng with the server's reason for each ref.
  it("reads unpack ok with an ok ref, and an ng ref with its reason", () => {
    expect(parseReportStatus(status("unpack ok\n", "ok refs/heads/main\n"))).toEqual({ unpack: "ok", refs: [{ ref: "refs/heads/main", ok: true }] });
    expect(parseReportStatus(status("unpack ok\n", "ng refs/heads/main pre-receive hook declined\n")).refs).toEqual([{ ref: "refs/heads/main", ok: false, reason: "pre-receive hook declined" }]);
    // Wrong reading: the reason is cut at its first space, or an ng line without a reason is read as ok.
    expect(parseReportStatus(status("unpack ok\n", "ng refs/heads/main\n")).refs).toEqual([{ ref: "refs/heads/main", ok: false, reason: "" }]);
  });
  it("gives the server's words for an unpack error", () => {
    expect(parseReportStatus(status("unpack index-pack abnormal exit\n", "ng refs/heads/main unpacker error\n")).unpack).toBe("index-pack abnormal exit");
  });
  it("names the field for a missing unpack line, a line that is neither ok nor ng, a list with no flush, and no ref at all", () => {
    expect(thrown(() => parseReportStatus(status("ok refs/heads/main\n"))).field).toBe("unpack");
    expect(thrown(() => parseReportStatus(Buffer.from("0000"))).field).toBe("unpack");
    expect(thrown(() => parseReportStatus(status("unpack \n", "ok refs/heads/main\n"))).field).toBe("unpack");
    expect(thrown(() => parseReportStatus(status("unpack ok\n", "maybe refs/heads/main\n"))).field).toBe("command-status");
    expect(thrown(() => parseReportStatus(pkt("unpack ok\n"))).field).toBe("command-status");
    expect(thrown(() => parseReportStatus(status("unpack ok\n"))).field).toBe("command-status");
  });
});
