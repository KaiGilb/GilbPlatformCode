// The pure rules, ported from the Vue unit's lightboxCore tests.
import { describe, expect, test } from "vitest";
import { largestOf, panLimit, parseSrcset, readSwipe, rubber, zoomAround } from "./gestures";
import { CSS } from "./styles";

test.each([
  [-80, 0, 300, 1], [80, 0, 300, -1], [-69, 0, 900, 0], [-30, 0, 40, 1],
  [0, 90, 300, "close"], [0, 89, 900, 0], [0, -200, 100, 0], [80, 80, 300, 0],
] as const)("readSwipe(%i, %i) in %i ms is %s", (dx, dy, ms, out) => expect(readSwipe(dx, dy, ms)).toBe(out));

describe("zoom and pan", () => {
  test("a picture that still fits cannot be panned; a zoomed one only to its edge", () => {
    expect(panLimit(1, 100, 50, 200, 200)).toEqual({ x: 0, y: 0 });
    expect(panLimit(4, 100, 50, 200, 300)).toEqual({ x: 100, y: 0 });
  });
  test("zooming around a point keeps the spot under it", () => {
    const z = zoomAround(1, 0, 0, 2, 30, -10);
    expect([z.tx, z.ty]).toEqual([-30, 10]);
    expect((30 - z.tx) / z.scale).toBe(30);
  });
  test("past the edges it gives a little", () => {
    expect([rubber(5, 0, 10), rubber(20, 0, 10), rubber(-10, 0, 10)]).toEqual([5, 13, -3]);
  });
});

describe("the largest file", () => {
  const img = (html: string, current?: string) => {
    document.body.innerHTML = html;
    const i = document.querySelector("img")!;
    if (current !== undefined) Object.defineProperty(i, "currentSrc", { value: current });
    return i;
  };
  const html = `<picture><source type="image/avif" srcset="/a-400.avif 400w, /a-2000.avif 2000w, /a-800.avif 800w">
    <source type="image/webp" srcset="/a-400.webp 400w, /a-2000.webp 2000w"><img src="/a.jpg" srcset="/a-1200.jpg 1200w" alt="x"></picture>`;
  test.each(["avif", "webp"])("is of the type the browser uses (%s)", (type) => {
    expect(largestOf(img(html, new URL(`/a-400.${type}`, document.baseURI).href))!.url).toBe(`/a-2000.${type}`);
  });
  test("for a picture not loaded yet it is from the first list", () => {
    expect(largestOf(img(html, ""))!.url).toBe("/a-2000.avif");
  });
  test("an address with commas survives; no srcset gives none", () => {
    expect(parseSrcset("/i,w_1/a.jpg 1x, /i,w_2/a.jpg 2x").map((c) => c.url)).toEqual(["/i,w_1/a.jpg", "/i,w_2/a.jpg"]);
    expect(largestOf(img('<img src="/a.jpg" alt="x">', ""))).toBeUndefined();
  });
});

test("style: colours sit in --site-block variables, no keyframe animation, forced colours keep edges", () => {
  const bad = [...CSS.matchAll(/#[0-9a-fA-F]{3,8}\b|\brgba?\(/g)].filter((m) => !/var\(--site-block-[a-z-]+,$/.test(CSS.slice(Math.max(0, m.index - 80), m.index)));
  expect(bad).toEqual([]);
  expect(CSS).not.toContain("animation");
  expect(CSS).toContain("forced-colors:active");
});
