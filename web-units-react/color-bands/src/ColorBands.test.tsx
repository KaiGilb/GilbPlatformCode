import { afterEach, describe, expect, test } from "vitest";
import { cleanup, render } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { ColorBands } from "./index";
import { letters } from "./fit";

afterEach(cleanup);
const CSS = readFileSync(join(process.cwd(), "src", "bands.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/\s+/g, " ");
const one = <T extends Element = HTMLElement>(s: string) => document.querySelector<T>(s);
const all = (s: string) => [...document.querySelectorAll<HTMLElement>(s)];

describe("ColorBands", () => {
  test("each band is a section headed by its mark and second word, read with a space between", () => {
    render(<ColorBands bands={[{ mark: "01", second: "Monday" }, { mark: "02" }]} />);
    expect(all("section")).toHaveLength(2);
    expect(all("h2").map((h) => h.textContent)).toEqual(["01 Monday", "02"]);
  });
  test("each top line is sized from its own words; a long pair is marked to take two lines on a phone", () => {
    render(<ColorBands bands={[{ mark: "01", second: "Mo" }, { mark: "Mittwoch", second: "Dienstleistungen" }, { mark: "Dienstleistungen" }]} />);
    const s = all("section");
    expect(s[0]!.style.getPropertyValue("--gw-letters")).toBe(String(letters("01") + letters("Mo") + 1));
    expect(s[1]!.style.getPropertyValue("--gw-word")).toBe(String(letters("Dienstleistungen")));
    expect(s.map((x) => x.classList.contains("gw-bands-long"))).toEqual([false, true, false]);
  });
  test("grounds take turns; a name is a class, a colour of one's own is a variable with its ink", () => {
    render(<ColorBands bands={[{ mark: "a" }, { mark: "b" }, { mark: "c" }, { mark: "d" }, { mark: "e" }]} />);
    expect(all("section").map((s) => /gw-bands-ground-(\w+)/.exec(s.className)?.[1])).toEqual(["accent", "tint", "ink", "page", "accent"]);
    cleanup();
    render(<ColorBands bands={[{ mark: "a", ground: "#123456", ink: "#ffffff" }]} />);
    const s = one("section")!;
    expect(s.className).toBe("gw-bands-band");
    expect([s.style.getPropertyValue("--gw-band-ground"), s.style.getPropertyValue("--gw-band-ink")]).toEqual(["#123456", "#ffffff"]);
  });
  test("rows are a list; the time column is there only when a row has a time", () => {
    render(<ColorBands bands={[{ mark: "a", rows: [{ time: "09:00", title: "Doors", note: "Coffee" }, { title: "Talk" }] }]} />);
    expect(all("ul li")).toHaveLength(2);
    expect(all(".gw-bands-time")).toHaveLength(2);
    expect(all("li")[0]!.textContent).toBe("09:00 Doors Coffee");
    cleanup();
    render(<ColorBands bands={[{ mark: "a", rows: [{ title: "Bread", note: "40" }] }]} />);
    expect(one(".gw-bands-time")).toBeNull();
    expect(one("ul")!.className).toContain("gw-bands-untimed");
  });
  test("at most three columns, titled one heading level under the top line", () => {
    render(<ColorBands headingLevel={1} bands={[{ mark: "a", columns: [1, 2, 3, 4].map((i) => ({ title: `t${i}`, text: "x" })) }]} />);
    expect(all("h1")).toHaveLength(1);
    expect(all("h2")).toHaveLength(3);
    expect(one(".gw-bands-columns")!.style.getPropertyValue("--gw-cols")).toBe("3");
  });
  test("the site's own content goes under the grid; sticking can be turned off", () => {
    render(<ColorBands bands={[{ mark: "a", children: <a href="/x/">Book</a> }]} />);
    expect(one(".gw-bands-body a")).not.toBeNull();
    expect(one(".gw-bands")!.className).toContain("gw-bands-stick");
    cleanup();
    render(<ColorBands stick={false} bands={[{ mark: "a" }]} />);
    expect(one(".gw-bands")!.className).toBe("gw-bands");
  });
});

describe("the style sheet", () => {
  test("the line is held, the next band starts one line higher over an empty space, and only on a tall enough screen", () => {
    expect(CSS).toContain("@media screen and (min-height: 30rem) { .gw-bands-stick .gw-bands-head { position: sticky;");
    expect(CSS).toContain('.gw-bands-stick .gw-bands-band:not(:last-child)::after { content: ""; flex: none; height: var(--gw-head); margin-top: auto; }');
    expect(CSS).toContain(".gw-bands-stick .gw-bands-band:not(:last-child) { margin-bottom: calc(-1 * var(--gw-head)); }");
    expect(CSS).toContain("position: relative; isolation: isolate;");
  });
  test("nothing moves by itself, and no ancestor of the line traps it", () => {
    expect(CSS).not.toMatch(/animation|transition|overflow: (hidden|clip|auto|scroll)/);
  });
});
