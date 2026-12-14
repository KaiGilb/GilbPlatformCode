// A sealed viewer frame can reach no address.
// Wrong reading: "the CSP blocks addresses because default-src is 'none'" — a later worker-src or script-src directive re-opens what default-src closed, so each directive is pinned
// exactly (an earlier test pinned worker-src and the absence of a host; this one pins every directive, so any loosening of any one is red).
import { describe, expect, it } from "vitest";
import { frameCsp } from "./frameHtml";

const NONCE = "0".repeat(32);
const EXPECTED: Record<string, string> = {
  "default-src": "'none'",
  "script-src": `'nonce-${NONCE}' blob: 'wasm-unsafe-eval'`,
  "worker-src": "blob:",
  "style-src": "'unsafe-inline'",
  "img-src": "blob: data:",
  "font-src": "blob: data:",
  "connect-src": "blob: data:",
  "media-src": "'none'",
  "object-src": "'none'",
  "frame-src": "'none'",
  "base-uri": "'none'",
  "form-action": "'none'",
  webrtc: "'block'",
};
const parse = (csp: string): Record<string, string> =>
  Object.fromEntries(csp.split("; ").map((d) => [d.split(" ")[0]!, d.split(" ").slice(1).join(" ")]));

describe("frameCsp: every directive of the frame's policy", () => {
  const dirs = parse(frameCsp(NONCE));
  it("has exactly the directives we expect, each with exactly the value we expect", () => {
    expect(Object.keys(dirs).sort()).toEqual(Object.keys(EXPECTED).sort());
    for (const [name, value] of Object.entries(EXPECTED)) expect(dirs[name], name).toBe(value);
  });
  it("worker-src allows blob: only (a worker from an address could send anywhere)", () => {
    expect(dirs["worker-src"]).toBe("blob:");
  });
  it("no directive names a host, a scheme other than blob:/data:, or *", () => {
    for (const [name, value] of Object.entries(dirs)) {
      expect(value, name).not.toMatch(/\*|https?:|wss?:|ftp:|filesystem:|'self'/);
    }
  });
});
