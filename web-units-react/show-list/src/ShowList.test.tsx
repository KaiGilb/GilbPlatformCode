import { afterEach, describe, expect, test } from "vitest";
import { cleanup, render } from "@testing-library/react";
import { StrictMode } from "react";
import { ShowList, type ShowListItem } from "./index";

const NAMES = ["One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine"];
const items = (n: number): ShowListItem[] => NAMES.slice(0, n).map((name) => ({ name, text: `${name} line.`, image: "/a.png", imageAlt: `${name} picture` }));
const all = (s: string) => [...document.querySelectorAll<HTMLElement>(s)];
const section = () => all(".gw-list")[0]!;
afterEach(cleanup);

describe("ShowList", () => {
  test("every name with its text and picture, at most eight", () => {
    render(<ShowList items={items(9)} />);
    expect(all(".gw-list-item")).toHaveLength(8);
    for (const li of all(".gw-list-item")) expect(li.querySelectorAll(".gw-list-name, .gw-list-text, img")).toHaveLength(3);
  });
  test("with a link the name is the link; without it is not focusable", () => {
    render(<ShowList items={[{ name: "A", to: "/a/" }, { name: "B" }]} />);
    expect(all("a").map((a) => [a.textContent, a.getAttribute("href")])).toEqual([["A", "/a/"]]);
  });
  test("the size follows the longest name, and each name its own longest word", () => {
    render(<ShowList items={[{ name: "Kitchen school" }, { name: "Dienstleistungen" }]} />);
    expect(section().style.getPropertyValue("--gw-letters")).toBe("17");
    expect(all(".gw-list-item").map((i) => i.style.getPropertyValue("--gw-own"))).toEqual(["8", "17"]);
  });
  test("without pictures it says so and the script stays away", () => {
    render(<ShowList items={[{ name: "A", text: "a" }, { name: "B" }]} />);
    expect(section().classList.contains("gw-list-pictured")).toBe(false);
    expect(section().hasAttribute("data-live")).toBe(false);
  });
  test("in React the script runs once and is taken off again, also in strict mode", () => {
    const view = render(<StrictMode><ShowList items={items(4)} /></StrictMode>);
    const el = section();
    expect(el.hasAttribute("data-live")).toBe(true);
    view.unmount();
    expect(el.hasAttribute("data-live")).toBe(false);
  });
  test("priority, side, ground and heading levels", () => {
    render(<ShowList heading="H" headingLevel={1} side="end" ground="accent" priority items={items(4)} />);
    expect(all("img").map((i) => i.getAttribute("loading"))).toEqual(["eager", "lazy", "lazy", "lazy"]);
    expect(section().classList.contains("gw-list-end")).toBe(true);
    expect(section().classList.contains("gw-list-on-accent")).toBe(true);
    expect([all("h1").length, all("h2").length]).toEqual([1, 4]);
  });
  test("names are dimmed by color and only on the page and ink grounds", async () => {
    const { readFileSync } = await import("node:fs");
    const css = readFileSync("src/list.css", "utf8");
    expect(css).toContain(".gw-list-on-page, .gw-list-on-ink { --gw-list-strength: 66%; }");
    expect(css).toContain("var(--gw-list-dim, var(--gw-list-strength, 100%))");
    expect(css).not.toMatch(/\.gw-list-name[^{]*\{[^}]*opacity/);
  });
});
