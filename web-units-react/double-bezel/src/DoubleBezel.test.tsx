import { describe, expect, test } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { readFileSync } from "node:fs";
import { DoubleBezel } from "./index";

const draw = (node: React.ReactNode) => {
  const el = document.createElement("div");
  el.innerHTML = renderToStaticMarkup(node);
  return el.firstElementChild as HTMLElement;
};

describe("DoubleBezel", () => {
  test("the shell, the core and the content inside the core", () => {
    const el = draw(<DoubleBezel><p>x</p></DoubleBezel>);
    expect(el.className).toBe("gw-bezel");
    expect(el.firstElementChild!.className).toBe("gw-bezel-core");
    expect(el.querySelector(".gw-bezel-core > p")!.textContent).toBe("x");
  });
  test("no tint: transparent at 0.16; tint and tintAlpha set the two variables", () => {
    const plain = draw(<DoubleBezel />);
    expect([plain.style.getPropertyValue("--gw-bezel-tint"), plain.style.getPropertyValue("--gw-bezel-tint-a")]).toEqual(["transparent", "0.16"]);
    const tinted = draw(<DoubleBezel tint="red" tintAlpha={0.5} />);
    expect([tinted.style.getPropertyValue("--gw-bezel-tint"), tinted.style.getPropertyValue("--gw-bezel-tint-a")]).toEqual(["red", "0.5"]);
  });
  test("onDark adds the dark class", () => {
    expect(draw(<DoubleBezel onDark />).className).toBe("gw-bezel gw-bezel-dark");
  });
  test("the dark mount is dark whatever the theme's text colour, and its own text reads on it", () => {
    const css = readFileSync("src/double-bezel.css", "utf8");
    // A grey of lightness L has the relative luminance L cubed; white text on it.
    const onWhite = (luminance: number) => 1.05 / (luminance + 0.05);
    const held = [...css.matchAll(/min\(l, ([0-9.]+)\) c h\)/g)].map((m) => Number(m[1]));
    expect(held).toHaveLength(2);
    for (const l of held) expect(onWhite(l ** 3)).toBeGreaterThanOrEqual(4.5);
    const fallback = /--site-block-bezel-core-dark, #([0-9a-f]{2})/.exec(css)![1]!;
    expect(onWhite((parseInt(fallback, 16) / 255) ** 2.2)).toBeGreaterThanOrEqual(4.5);
    expect(css).toContain("color: var(--site-block-bezel-text-dark, #ffffff);");
  });
  test("a device-frame browser window inside drops its border, corner and shadow", () => {
    const css = readFileSync("src/double-bezel.css", "utf8").replace(/\s+/g, " ");
    expect(css).toContain(".gw-bezel-core .gw-device-browser { border: 0; border-radius: 0; box-shadow: none; }");
  });
  test("the README lists exactly the --site-block-* variables the style reads", () => {
    const names = (s: string) => [...new Set(s.match(/--site-block-[a-z]+(-[a-z]+)*/g))].sort();
    expect(names(readFileSync("README.md", "utf8"))).toEqual(names(readFileSync("src/double-bezel.css", "utf8")));
  });
});
