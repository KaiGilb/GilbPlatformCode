import { describe, expect, it } from "vitest";
import { tameCss } from "./pdfCss";

describe("tameCss", () => {
  it("replaces every picture the PDF.js CSS points at by address, so it asks for none", () => {
    const css = '.a{background:url(images/x.svg) no-repeat}.b{mask-image:url( "images/y.svg" )}.c{content:url(\'images/z.gif\')}.d{cursor:url(images/c.svg),auto}';
    const out = tameCss(css);
    expect(out).not.toMatch(/images\//);
    expect(out).toContain(".a{background:none no-repeat}");
  });
  it("keeps data: pictures and fragment references", () => {
    const css = '.a{background:url("data:image/svg+xml,<svg/>")}.b{mask:url(#alttext-manager-mask)}';
    expect(tameCss(css)).toBe(css);
  });
  it("leaves nothing in the real PDF.js CSS that is an address", async () => {
    const real = (await import("pdfjs-dist/web/pdf_viewer.css?raw")).default as string;
    const out = tameCss(real);
    expect(out.match(/url\(\s*(?!["']?(?:data:|#))[^)]*\)/g) ?? []).toEqual([]);
  });
});
