import { afterEach, describe, expect, test } from "vitest";
import { cleanup, render } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { ReactNode } from "react";
import { BentoPanels, type BentoPanel } from "./index";

afterEach(cleanup);
const CSS = readFileSync(join(process.cwd(), "src", "bento.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
const one = <T extends Element = HTMLElement>(s: string) => document.querySelector<T>(s);
const all = (s: string) => [...document.querySelectorAll<HTMLElement>(s)];
const panels = (n: number): BentoPanel[] => Array.from({ length: n }, (_, i) => ({ title: `T${i + 1}`, label: `L${i + 1}`, text: `Text ${i + 1}.` }));
const FakeLink = ({ to, className, children }: { to?: string; className?: string; children?: ReactNode }) => (
  <a data-to={to} href={to} className={className}>
    {children}
  </a>
);

/** Places a count's panels on the twelve columns the way a grid does, from the style sheet's own rules. */
function place(count: number) {
  const wide = CSS.slice(CSS.indexOf("@media (min-width: 62rem)"), CSS.indexOf(".gw-bento-grid.gw-bento-even"));
  const rules = [...wide.matchAll(new RegExp(`\\.gw-bento-of-${count} > :nth-child\\((\\d)\\) \\{([^}]*)\\}`, "g"))];
  const cells: number[][] = [];
  const free = (r: number, a: number, b: number) => (cells[r] ?? []).slice(a, b).every((v) => !v);
  let row = 0;
  let col = 0;
  for (const [, nth, body] of rules) {
    const [a, b] = /grid-column: (\d+) \/ (\d+)/.exec(body!)!.slice(1).map((v) => Number(v) - 1) as [number, number];
    const span = /grid-row: 1 \/ 3/.test(body!) ? 2 : 1;
    if (a < col) row++;
    while (!free(row, a, b)) row++;
    for (let r = row; r < row + span; r++) {
      cells[r] ??= [];
      for (let c = a; c < b; c++) {
        expect(cells[r]![c], `overlap at panel ${nth}`).toBeUndefined();
        cells[r]![c] = Number(nth);
      }
    }
    col = b;
  }
  return { rules: rules.length, cells };
}

describe("BentoPanels", () => {
  test.each([4, 5, 6, 7])("%i panels fill every cell of every row, without overlap", (n) => {
    const { rules, cells } = place(n);
    expect(rules).toBe(n);
    for (const row of cells) expect(Array.from({ length: 12 }, (_, i) => row[i] ?? 0)).not.toContain(0);
    const area = (p: number) => cells.flat().filter((v) => v === p).length;
    expect(area(1)).toBeGreaterThan(area(2));
    for (let p = 3; p <= n; p++) if (!(n === 5 && p === 5)) expect(area(2)).toBeGreaterThanOrEqual(area(p));
  });
  test("two columns only between the phone and the wide shapes, the first across and a lone last one across", () => {
    expect(CSS).toContain("@media (min-width: 40rem) and (max-width: 61.99rem)");
    expect(CSS).toContain(".gw-bento-panel:first-child, .gw-bento-panel:nth-child(even):last-child { grid-column: 1 / -1; }");
  });
  test.each([4, 5, 6, 7])("%i panels: one brand, one near black, one outlined, and no tone beside itself", (n) => {
    render(<BentoPanels panels={panels(n)} />);
    const tones = all(".gw-bento-panel").map((p) => p.className.match(/gw-bento-(brand|ink|tint|deep|soft|outline)/)![1]);
    for (const t of ["brand", "ink", "outline"]) expect(tones.filter((x) => x === t)).toHaveLength(1);
    tones.forEach((t, i) => expect(t).not.toBe(tones[i + 1]));
    expect(one("ul")!.className).toBe(`gw-bento-grid gw-bento-of-${n}`);
  });
  test.each([1, 3, 8, 14])("%i panels are drawn as even rows that fill themselves", (n) => {
    render(<BentoPanels panels={panels(n)} />);
    expect(one("ul")!.className).toBe("gw-bento-grid gw-bento-even");
    expect(all("li")).toHaveLength(n);
  });
  test("a panel's own tone wins", () => {
    render(<BentoPanels panels={[{ title: "a", tone: "soft" }, ...panels(3)]} />);
    expect(one("li")!.className).toContain("gw-bento-soft");
  });
  test("headings: the section's, the panels one lower; without one the panels take its level", () => {
    render(<BentoPanels title="H" panels={panels(4)} />);
    expect(all("h2")).toHaveLength(1);
    expect(all("h3")).toHaveLength(4);
    cleanup();
    render(<BentoPanels panels={panels(4)} />);
    expect(all("h2")).toHaveLength(4);
    expect(one(".gw-bento-head")).toBeNull();
  });
  test("pictures: at the foot after the words, filling before them; only the first of a priority part loads at once", () => {
    const list: BentoPanel[] = [{ title: "a", image: "/a.png" }, { title: "b", image: "/b.png", place: "fill", imageAlt: "B" }, { title: "c", picture: <b>p</b> }];
    render(<BentoPanels panels={list} priority />);
    const order = all("li").map((li) => [...li.firstElementChild!.children].map((c) => c.className).join("|"));
    expect(order).toEqual(["gw-bento-words|gw-bento-picture", "gw-bento-picture|gw-bento-words", "gw-bento-words|gw-bento-picture"]);
    expect(all("img").map((i) => [i.getAttribute("loading"), i.getAttribute("alt")])).toEqual([["eager", ""], ["lazy", "B"]]);
    expect(all("li")[1]!.className).toContain("gw-bento-fill");
  });
  test("a panel with a route is one link named by its title, plain or the host's", () => {
    render(<BentoPanels panels={[{ title: "Visit", to: "/v/" }]} />);
    expect(one("a")!.getAttribute("href")).toBe("/v/");
    expect(one("a")!.textContent).toBe("Visit");
    cleanup();
    render(<BentoPanels panels={[{ title: "Visit", to: "/v/" }]} linkComponent={FakeLink} />);
    expect(one("a")!.getAttribute("data-to")).toBe("/v/");
  });
  test("words over a picture stand on at least 62 % black", () => {
    expect(CSS).toContain("linear-gradient(180deg, transparent, rgb(0 0 0 / 0.62) 5rem, rgb(0 0 0 / 0.8))");
    expect(CSS).toContain("padding-top: 5rem;");
  });
});
