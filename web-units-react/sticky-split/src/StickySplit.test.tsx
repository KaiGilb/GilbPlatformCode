import { afterEach, describe, expect, test } from "vitest";
import { cleanup, render } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { ReactNode } from "react";
import { StickySplit } from "./index";

afterEach(cleanup);
const CSS = readFileSync(join(process.cwd(), "src", "split.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/\s+/g, " ");
const one = <T extends Element = HTMLElement>(s: string) => document.querySelector<T>(s);
const all = (s: string) => [...document.querySelectorAll<HTMLElement>(s)];
const points = [
  { title: "One", body: "First.", image: "/1.png", imageAlt: "A jar" },
  { title: "Two", body: "Second.", image: "/2.png" },
  { title: "Three", picture: <b>own</b>, frame: "phone" as const },
];

describe("StickySplit", () => {
  test("each point's text sits in one item with its picture", () => {
    render(<StickySplit title="How" points={points} />);
    const items = all(".gw-split-item");
    expect(items).toHaveLength(3);
    expect(items[0]!.querySelector(".gw-split-text")!.textContent).toBe("OneFirst.");
    expect(items[0]!.querySelector("img")!.getAttribute("alt")).toBe("A jar");
    expect(items[1]!.querySelector("img")!.getAttribute("alt")).toBe("");
    expect(items[2]!.querySelector("b")!.textContent).toBe("own");
  });
  test("each link in the still column goes to its picture's item", () => {
    render(<StickySplit title="How" points={points} />);
    const links = all(".gw-split-link");
    const items = all(".gw-split-item");
    expect(links.map((a) => a.getAttribute("href"))).toEqual(items.map((i) => `#${i.id}`));
  });
  test("frames: the part's frame, a point's own over it, window dots hidden from readers", () => {
    render(<StickySplit title="How" points={points} />);
    expect(all(".gw-split-stage").map((s) => s.className.split(" ")[1])).toEqual(["gw-split-screen", "gw-split-screen", "gw-split-phone"]);
    expect(all(".gw-split-chrome")).toHaveLength(2);
    expect(one(".gw-split-chrome")!.getAttribute("aria-hidden")).toBe("true");
  });
  test("pictures wait, except the first one of a part with priority", () => {
    render(<StickySplit title="How" points={points} />);
    expect(all("img").map((i) => i.getAttribute("loading"))).toEqual(["lazy", "lazy"]);
    cleanup();
    render(<StickySplit title="How" points={points} priority />);
    expect(all("img").map((i) => i.getAttribute("loading"))).toEqual(["eager", "lazy"]);
    expect(one("img")!.getAttribute("fetchpriority")).toBe("high");
  });
  test("heading levels, side, ground and the site's own action", () => {
    render(<StickySplit title="How" points={points} headingLevel={1} side="end" ground="ink"><a href="/x">Go</a></StickySplit>);
    expect(one("h1")!.textContent).toBe("How");
    expect(all(".gw-split-item h2")).toHaveLength(3);
    expect(one("section")!.className).toBe("gw-split gw-split-end gw-split-ink");
    expect(one(".gw-split-action a")!.textContent).toBe("Go");
  });
  test("in the React app the part goes live, and is put back when it leaves", () => {
    const view = render(<StickySplit title="How" points={points} />);
    const section = one("section")!;
    expect(section.hasAttribute("data-live")).toBe(true);
    view.unmount();
    expect(section.hasAttribute("data-live")).toBe(false);
  });
  test("without the script the still column is not shown and no text is hidden", () => {
    const rest = CSS.replace(/\.gw-split\[data-live\][^{]*\{[^}]*\}/g, "");
    expect(rest).toContain(".gw-split-index { display: none; }");
    expect(rest).not.toMatch(/\.gw-split-(text|body|title|item) \{[^}]*(display: none|visibility|opacity)/);
  });
  test("the still column needs a wide and high screen, and reduced motion shows every text", () => {
    expect(CSS).toContain("@media screen and (min-width: 64rem) and (min-height: 38rem) {");
    expect(CSS).toContain("@media screen and (prefers-reduced-motion: reduce) { .gw-split[data-live] .gw-split-more { grid-template-rows: 1fr; }");
  });
});
