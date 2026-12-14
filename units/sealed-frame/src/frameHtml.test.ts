import { describe, expect, it } from "vitest";
import { frameCsp, frameHtml, newNonce } from "./frameHtml";

describe("frameHtml", () => {
  it("makes 128-bit nonces that differ", () => {
    const a = newNonce();
    expect(a).toMatch(/^[0-9a-f]{32}$/);
    expect(newNonce()).not.toBe(a);
  });
  it("puts the policy first, then the referrer, and one nonce'd script", () => {
    const n = "a".repeat(32);
    const html = frameHtml(n);
    expect(html.indexOf("Content-Security-Policy")).toBeLessThan(html.indexOf('name="referrer"'));
    expect(html.indexOf('charset="utf-8"')).toBeLessThan(html.indexOf("Content-Security-Policy"));
    expect(html.match(/<script/g)?.length).toBe(1);
    expect(html).toContain(`<script nonce="${n}">`);
    expect(frameCsp(n)).toContain(`script-src 'nonce-${n}' blob: 'wasm-unsafe-eval'`);
    for (const d of ["default-src 'none'", "connect-src blob: data:", "frame-src 'none'", "form-action 'none'", "base-uri 'none'", "object-src 'none'"]) expect(frameCsp(n)).toContain(d);
  });
  it("refuses a nonce that is not 32 hex digits", () => {
    expect(() => frameHtml('x"><script>')).toThrow();
  });
});
