import { afterEach, describe, expect, test } from "vitest";
import { cleanup, render } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { PictureMosaic } from "./index";

const WORDS = ["One", "Two", "Three", "Four", "Five", "Six", "Seven"];
const tiles = (n: number) => WORDS.slice(0, n).map((w, i) => (i % 3 === 2 ? { title: w, body: "Text." } : { title: w, image: "/a.svg" }));
const CSS = readFileSync(join(process.cwd(), "src", "picture-mosaic.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
const all = (s: string) => [...document.querySelectorAll<HTMLElement>(s)];
afterEach(cleanup);

/** The wide plan as the style sheet gives it: each tile's columns of 12 and rows, then grid placement. */
function filled(n: number, end: boolean) {
  const wide = CSS.slice(CSS.indexOf("@container (min-width: 44rem)"));
  const rules = [...wide.slice(0, wide.indexOf(".gw-mosaic-link")).matchAll(/([^{}]+)\{([^{}]*grid-column:[^{}]*)\}/g)];
  const host = all(".gw-mosaic-tile");
  const got = host.map(() => ({ column: "", row: "", weight: host.map(() => 0) }));
  const weigh = (s: string) => (s.match(/\.[a-z0-9-]+|\[[^\]]+\]|:(nth-child|last-child)/g) ?? []).length;
  host.forEach((el, i) => {
    let best = -1;
    for (const [, selectors, body] of rules)
      for (const one of selectors!.split(",").map((s) => s.trim()))
        if (el.matches(one) && weigh(one) >= best) {
          best = weigh(one);
          got[i]!.column = /grid-column:\s*([^;]+)/.exec(body!)![1]!.trim();
          got[i]!.row = /grid-row:\s*([^;]+)/.exec(body!)?.[1]?.trim() ?? got[i]!.row;
        }
    if (el.classList.contains("gw-mosaic-lead")) got[i]!.row = "1 / span 2";
  });
  const cells: (number | undefined)[][] = [];
  const free = (r: number, c: number, w: number, h: number) => {
    for (let y = r; y < r + h; y++) for (let x = c; x < c + w; x++) if (x > 11 || cells[y]?.[x] !== undefined) return false;
    return true;
  };
  const put = (i: number, r: number, c: number, w: number, h: number) => {
    for (let y = r; y < r + h; y++) for (let x = c; x < c + w; x++) (cells[y] ??= [])[x] = i;
  };
  let row = 0, col = 0;
  got.forEach(({ column, row: rows }, i) => {
    const m = /^(?:(\d+) \/ )?span (\d+)$/.exec(column)!;
    const w = Number(m[2]);
    const h = rows ? 2 : 1;
    if (m[1]) return put(i, 0, Number(m[1]) - 1, w, h);
    if (end) { row = 0; col = 0; } // grid-auto-flow: row dense
    while (!free(row, col, w, h)) if (++col > 11) { col = 0; row++; }
    put(i, row, col, w, h);
  });
  return cells.every((line) => line.length === 12 && Array.from(line).every((c) => c !== undefined));
}

describe("PictureMosaic", () => {
  for (let n = 3; n <= 7; n++)
    for (const side of ["start", "end"] as const)
      test(`${n} tiles, lead at the ${side}: the wide plan leaves no hole`, () => {
        render(<PictureMosaic tiles={tiles(n)} leadSide={side} />);
        expect(all(".gw-mosaic-tile")).toHaveLength(n);
        expect(filled(n, side === "end")).toBe(true);
      });
  test("narrow: two across leaves no hole: the last takes the row when it has no partner", () => {
    for (let n = 3; n <= 7; n++) {
      const full = `.gw-mosaic-grid[data-count="${n}"] > :last-child`;
      expect(CSS.slice(0, CSS.indexOf("@container")).includes(full)).toBe((n - 1) % 2 === 1);
    }
  });
  test("the marked lead comes first, wherever it was given", () => {
    render(<PictureMosaic tiles={tiles(4).map((t, i) => ({ ...t, lead: i === 2 }))} />);
    expect(all(".gw-mosaic-title").map((t) => t.textContent)).toEqual(["Three", "One", "Two", "Four"]);
    expect(all(".gw-mosaic-lead")[0]).toBe(all(".gw-mosaic-tile")[0]);
  });
  test("more than seven are not drawn", () => {
    render(<PictureMosaic tiles={[...tiles(7), { title: "Eight" }]} />);
    expect(all(".gw-mosaic-tile")).toHaveLength(7);
  });
  test("heading levels do not skip", () => {
    render(<PictureMosaic heading="H" tiles={tiles(3)} />);
    expect([all("h2").length, all("h3").length]).toEqual([1, 3]);
    cleanup();
    render(<PictureMosaic tiles={tiles(3)} />);
    expect(all("h2")).toHaveLength(3);
  });
  test("the three kinds of tile, priority and a link", () => {
    render(<PictureMosaic priority tiles={[{ image: "/a.svg", imageAlt: "A jug" }, { title: "T", tint: "ink" }, { title: "Go", image: "/b.svg", to: "/go/" }]} />);
    expect(all(".gw-mosaic-tile").map((t) => t.className.match(/gw-mosaic-(picture|words|both)/)![1])).toEqual(["picture", "words", "both"]);
    expect(all("img").map((i) => i.getAttribute("loading"))).toEqual(["eager", "lazy"]);
    expect(all("a").map((a) => [a.textContent, a.getAttribute("href")])).toEqual([["Go", "/go/"]]);
  });
});
