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

describe("createRedactor: round 2 (hacker R2-1, tester F3)", () => {
  const VAL = "v".repeat(12) + "Zq9"; // made up; built at run time
  // Spec: R2-1 — a quoted JSON key, any of the listed names, any letter case: the value goes, the name stays.
  it("quoted JSON keys: the value is redacted for each secret name, in any case, with or without a space", () => {
    const names = ["password", "passwd", "secret", "token", "api_key", "apiKey", "access_token", "client_secret", "clientSecret", "private_key", "SecretAccessKey", "AWS_SECRET_ACCESS_KEY"];
    for (const n of names) {
      for (const key of [n, n.toUpperCase(), n.toLowerCase()]) {
        for (const l of [`{"${key}":"${VAL}"}`, `{"${key}": "${VAL}"}`, `${key}: '${VAL}'`, `${key} = "${VAL} with space"`]) {
          const [o] = red(l);
          expect(o, l).not.toContain(VAL);
          expect(o, l).not.toContain("with space");
          expect(o.toLowerCase(), l).toContain(key.toLowerCase());
          expect(o, l).toContain("[redacted]");
        }
      }
    }
  });
  // Spec: R2-1 — `Authorization: token <x>` and `Authorization: Basic <x>` (a short value too: the scheme word and a space come first).
  it("Authorization headers with token and Basic schemes are redacted, whatever the length", () => {
    const [a, b, c] = red(`Authorization: token ${VAL}`, "Authorization: Basic " + "dXNlcjpw", `authorization: bearer ${VAL}`);
    expect(a).not.toContain(VAL);
    expect(b).not.toContain("dXNlcjpw");
    expect(c).not.toContain(VAL);
    expect(a).toMatch(/^Authorization: token \[redacted\]$/);
  });
  // Spec: R2-1 — private_key= and SSHPASS= (bare names).
  it("private_key= and SSHPASS= values are redacted", () => {
    const [a, b, c] = red(`private_key=${VAL}`, `SSHPASS=${VAL}`, `export SSHPASS='${VAL}'`);
    for (const o of [a, b, c]) expect(o).not.toContain(VAL);
    expect(a).toMatch(/^private_key=/);
  });
  // Spec: R2-1 — Stripe, Google and npm tokens by their shapes, and Slack xox[abprs]-; each built from pieces at run time.
  it("Stripe sk_live_/sk_test_/rk_live_, Google AIza, npm_ and Slack xox tokens are redacted", () => {
    const body = "Ab1".repeat(8);
    const tokens = [["sk", "_live_", body], ["sk", "_test_", body], ["rk", "_live_", body], ["AI", "za", "x".repeat(35)], ["npm", "_", "q".repeat(36)], ["xo", "xb-", "1234567890abcd"], ["xo", "xp-", "1234567890abcd"], ["xo", "xa-", "1234567890abcd"], ["xo", "xr-", "1234567890abcd"], ["xo", "xs-", "1234567890abcd"]].map((p) => p.join(""));
    for (const t of tokens) {
      const [o] = red(`value ${t} end`);
      expect(o, t).toBe("value [redacted] end");
    }
  });
  // Spec: R2-1 / F3 — a URL password holding `@` is redacted up to the LAST `@` before the host (part of it stayed before).
  it("a URL password that contains @ is redacted up to the last @ before the host", () => {
    const [a, b] = red("https://dev:p@ss:w0rd@host.example/x", "postgres://u:a@b@c@db.internal:5432/app");
    expect(a).toBe("https://[redacted]@host.example/x");
    expect(b).toBe("postgres://[redacted]@db.internal:5432/app");
  });
  // Spec: R2-1 — control bytes (C0, DEL, C1) and zero-width / format characters inside a token no longer hide it, and none of them is kept in what is shown.
  it("a token split by a zero-width space, a control byte, a C1 byte or a BOM is redacted, and the output holds none of them", () => {
    const t = "gh" + "p_" + "Q1".repeat(18);
    for (const cut of ["\u200b", "\u0001", "\u0085", "\ufeff", "\u200d", "\u00ad", "\u202e", "\u007f"]) {
      const [o] = red(`pushed ${t.slice(0, 10)}${cut}${t.slice(10)} done`);
      expect(o, JSON.stringify(cut)).toBe("pushed [redacted] done");
    }
    const [shown] = red("a\u200bb\u0001c\u0085d\te");
    expect(shown).toBe("abcd\te"); // invisible characters are dropped from what is kept; a tab stays
  });
  // Spec: R2-1 — a clean text stays EXACTLY as it was (no false alarm from the wider name pattern), incl. non-ASCII text.
  it("known clean text stays unchanged after the round 2 patterns", () => {
    const clean = [
      "tokenizer: whitespace and max_tokens=1000000 are fine", "the password policy and the secret garden", "token count: 5", "\"name\": \"build\", \"count\": 12",
      "see https://example.com:8080/a@b?x=1 and mailto:user@example.com", "ssh://gilbship@100.64.103.65 ready", "Authorization header missing", "caf\u00e9 \u65e5\u672c\u8a9e ok\ttab",
      "sk-short and npm_short and AIza-short and skate_live_ok", "step 3/9 ok: built 0123456789abcdef in 12s",
    ];
    expect(red(...clean)).toEqual(clean);
  });
});
