// @vitest-environment node
// Approved actions (0.4.2, fix round 2, batch 4): the redaction of the ship's output catches more secrets (Agent.Hacker L3).
// MOCK throughout: the lines are made-up text fed to createRedactor and, for the last test, to a stand-in ship run; no gh, ssh, key or network.
// The secrets below are made-up strings with the right SHAPE only (none is a real credential). Each is built at run time from pieces, so no literal in this
// source looks like a secret to a scanner (GitHub push protection refused the earlier literals).
import { describe, expect, it } from "vitest";
import { createRedactor } from "./approvedActions.ts";

const red = (...lines) => { const r = createRedactor(); return lines.map(r); };
const GH = "gh" + "p_" + "Q1".repeat(18); // 36 characters after the prefix, the shape of a classic token
const AWS_ID = "AK" + "IA" + "A".repeat(16);
const AWS_SECRET = "Z".repeat(20) + "/" + "Y".repeat(19); // 40 characters, the shape of an AWS secret key
const DASH = "-".repeat(5);
const begin = (t) => `${DASH}BEGIN ${t}${DASH}`;
const end = (t) => `${DASH}END ${t}${DASH}`;
const BEARER = "Bearer " + "q".repeat(20);
const ESC = "\u001b";

describe("createRedactor: the new patterns (L3)", () => {
  // Spec: L3 — a PGP private key block is redacted whole, body lines too (before: `PRIVATE KEY BLOCK-----` did not match and the body showed).
  it("a PGP PRIVATE KEY BLOCK is redacted whole", () => {
    const out = red("before", begin("PGP PRIVATE KEY BLOCK"), "lQOYBGabcdefSECRETBODY", "=abcd", end("PGP PRIVATE KEY BLOCK"), "after");
    expect(out.join("\n")).not.toMatch(/SECRETBODY|BEGIN PGP|END PGP|=abcd/);
    expect(out[0]).toBe("before");
    expect(out[5]).toBe("after");
  });
  // Spec: L3 — aws_secret_access_key in any case, with or without quotes, with = or :, plain or JSON.
  it("aws_secret_access_key is redacted in any case, with or without quotes", () => {
    const secret = AWS_SECRET;
    for (const l of [`aws_secret_access_key = ${secret}`, `AWS_SECRET_ACCESS_KEY=${secret}`, `aws_secret_access_key = "${secret}"`, `Aws_Secret_Access_Key: '${secret}'`, `{"aws_secret_access_key": "${secret}"}`]) {
      const [o] = red(l);
      expect(o, l).not.toContain("ZZZZZZZZ");
      expect(o, l).not.toContain("YYYYYYYY");
      expect(o, l).toContain("[redacted]");
    }
  });
  // Spec: L3 — credentials inside a URL (scheme://user:pass@host) are removed; the host stays so the log is still readable.
  it("scheme://user:pass@host loses its credentials, keeps the host", () => {
    const [a, b] = red("DATABASE_URL=postgres://dbuser:s3cretpw@db.internal:5432/app", "git clone https://kai:hunter22@github.com/o/r.git");
    expect(a).not.toMatch(/dbuser|s3cretpw/);
    expect(a).toContain("@db.internal:5432/app");
    expect(b).not.toMatch(/kai:|hunter22/);
    expect(b).toContain("@github.com/o/r.git");
  });
  // Spec: L3 — ANSI colour codes in the middle of a token no longer hide it; what is shown and stored is the stripped text (the codes are dropped, not just ignored for matching).
  it("a GitHub token split by ANSI codes is redacted, and the output holds no escape code", () => {
    const split = `pushed ${ESC}[31mghp_${ESC}[0m${GH.slice(4, 20)}${ESC}[1m${GH.slice(20)}${ESC}[0m done`;
    const [o] = red(split);
    expect(o).not.toContain("Q1Q1Q1Q1");
    expect(o).not.toContain(ESC);
    expect(o).toBe("pushed [redacted] done");
    expect(red(`${ESC}[32mok${ESC}[0m ${ESC}]0;title\u0007green`)[0]).toBe("ok green"); // colour and an OSC title are removed from clean text as well
  });
  // Spec: L3 — a clean text stays exactly as it was (no false positives from the new patterns); every old pattern still works.
  it("known clean text is unchanged; the old patterns still redact", () => {
    const clean = ["step 3/9 ok: built 0123456789abcdef in 12s", "see https://example.com:8080/path?x=1 and ssh://gilbship@100.64.103.65", "user@example.com wrote: the secret garden", begin("PUBLIC KEY")];
    expect(red(...clean)).toEqual(clean);
    const [t, b, k, p] = red(GH, `Authorization: ${BEARER}`, AWS_ID, "password=hunter2hunter2");
    expect([t, b, k, p].join(" ")).not.toMatch(/Q1Q1Q1Q1|qqqqqqqqqq|AAAAAAAAAA|hunter2hunter2/);
    expect(red(begin("OPENSSH PRIVATE KEY"), "b3Blbn", end("OPENSSH PRIVATE KEY"), "x").join("|")).toBe("[redacted: private key]|[redacted: private key]|[redacted: private key]|x");
  });
});
