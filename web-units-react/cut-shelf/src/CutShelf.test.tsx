import { afterEach, describe, expect, test, vi } from "vitest";
import { cleanup, fireEvent, render } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { CutShelf, enhanceCutShelf } from "./index";
import { letters } from "./fit";

const ITEMS = [{ title: "Rye loaf", text: "Three days of sour.", meta: "89 kr", image: "a.jpg", to: "/rye/" }, { title: "Coffee", meta: "35 kr" }, { title: "Soup", color: "#000000", ink: "#ffffff" }];
const root = () => document.querySelector<HTMLElement>(".gw-shelf")!;
const all = (s: string) => [...document.querySelectorAll<HTMLElement>(s)];
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe("CutShelf", () => {
  test("a heading, one card per thing with name, line and price; the heading levels follow", () => {
    render(<CutShelf title="This week" items={ITEMS} />);
    expect(document.querySelector("h2")!.textContent).toBe("This week");
    expect(all(".gw-shelf-card h3").map((e) => e.textContent)).toEqual(["Rye loaf", "Coffee", "Soup"]);
    expect(all(".gw-shelf-meta").map((e) => e.textContent)).toEqual(["89 kr", "35 kr"]);
  });
  test("a card with a picture is a picture card, one without is a text card, and it takes its own colours", () => {
    render(<CutShelf title="x" items={ITEMS} />);
    const c = all(".gw-shelf-card");
    expect(c[0]!.classList.contains("gw-shelf-pictured")).toBe(true);
    expect(c[0]!.querySelector("img")!.getAttribute("loading")).toBe("lazy");
    expect(c[1]!.classList.contains("gw-shelf-plain")).toBe(true);
    expect(c[2]!.style.getPropertyValue("--gw-shelf-field")).toBe("#000000");
    expect(c[2]!.style.getPropertyValue("--gw-shelf-field-ink")).toBe("#ffffff");
  });
  test("priority loads the first picture at once", () => {
    render(<CutShelf title="x" items={ITEMS} priority />);
    const img = document.querySelector("img")!;
    expect([img.getAttribute("loading"), img.getAttribute("fetchpriority")]).toEqual(["eager", "high"]);
  });
  test("a link is the name, given href, or `to` for the host's link", () => {
    render(<CutShelf title="x" items={ITEMS} />);
    expect(document.querySelector("a")!.getAttribute("href")).toBe("/rye/");
    cleanup();
    const Link = ({ to, ...p }: { to?: string }) => <a data-to={to} {...p} />;
    render(<CutShelf title="x" items={ITEMS} linkComponent={Link} />);
    expect(document.querySelector("a")!.getAttribute("data-to")).toBe("/rye/");
  });
  test("phone lines are drawn beside the wide ones", () => {
    render(<CutShelf title="Today's counter" phoneLines={["Today's", "counter"]} items={ITEMS} />);
    expect(all(".gw-shelf-wide .gw-shelf-line")).toHaveLength(1);
    expect(all(".gw-shelf-phone .gw-shelf-line")).toHaveLength(2);
  });
});

/** jsdom has no layout: give the row one, 3 cards of 300 px in a 500 px box. */
function layout(scrollWidth = 900) {
  const track = document.querySelector<HTMLElement>(".gw-shelf-track")!;
  Object.defineProperties(track, { scrollWidth: { value: scrollWidth, configurable: true }, clientWidth: { value: 500, configurable: true } });
  all(".gw-shelf-card").forEach((c, i) => Object.defineProperty(c, "offsetLeft", { value: 20 + i * 300, configurable: true }));
  const to = vi.fn((o: ScrollToOptions) => { track.scrollLeft = o.left!; });
  track.scrollTo = to as never;
  return { track, to };
}

describe("the script", () => {
  const draw = () => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    render(<CutShelf title="x" items={ITEMS} />, { container: host });
  };
  const nav = () => document.querySelector<HTMLElement>(".gw-shelf-nav")!;
  const [prev, next] = [() => all(".gw-shelf-nav button")[0]!, () => all(".gw-shelf-nav button")[1]!];
  test("the buttons are hidden in the HTML; nothing to scroll keeps them hidden", () => {
    draw();
    expect(nav().hidden).toBe(true);
  });
  test("next and previous move one card and stop at the ends, two quick presses two cards", () => {
    draw();
    enhanceCutShelf(root())();
    const { to } = layout();
    enhanceCutShelf(root());
    expect(nav().hidden).toBe(false);
    expect(prev().getAttribute("aria-disabled")).toBe("true");
    fireEvent.click(next());
    fireEvent.click(next());
    expect(to.mock.calls.map((c) => c[0].left)).toEqual([300, 400]);
    expect(next().getAttribute("aria-disabled")).toBe("true");
    fireEvent.click(prev());
    expect(to.mock.calls.at(-1)![0].left).toBe(300);
  });
  test("two presses while the row is still on its way go two cards", () => {
    draw();
    enhanceCutShelf(root())();
    const { to } = layout(2000);
    to.mockImplementation(() => {});
    enhanceCutShelf(root());
    fireEvent.click(next());
    fireEvent.click(next());
    expect(to.mock.calls.map((c) => c[0].left)).toEqual([300, 600]);
  });
  test("a row resting a pixel short of a card still moves on to the next one", () => {
    draw();
    enhanceCutShelf(root())();
    const { to, track } = layout(2000);
    enhanceCutShelf(root());
    track.scrollLeft = 299;
    fireEvent.click(next());
    expect(to.mock.calls.at(-1)![0].left).toBe(600);
  });
  test("twice is once, and taking it off leaves the HTML as drawn", () => {
    draw();
    enhanceCutShelf(root())();
    layout();
    const off = enhanceCutShelf(root());
    expect(enhanceCutShelf(root())).toBe(off);
    off();
    expect(nav().hidden).toBe(true);
    expect(root().hasAttribute("data-enhanced")).toBe(false);
    expect(prev().hasAttribute("aria-disabled")).toBe(false);
  });
});

describe("the ground", () => {
  test("page, ink and accent are classes; any other colour is a variable; ink sets the words", () => {
    for (const g of ["page", "ink", "accent"]) {
      render(<CutShelf title="x" items={ITEMS} ground={g} />);
      expect(root().classList.contains(`gw-shelf-on-${g}`)).toBe(true);
      expect(root().getAttribute("style") ?? "").not.toContain("--gw-ground");
      cleanup();
    }
    render(<CutShelf title="x" items={ITEMS} ground="#123456" ink="#fedcba" />);
    expect(root().classList.contains("gw-shelf-on-own")).toBe(true);
    expect(root().style.getPropertyValue("--gw-ground")).toBe("#123456");
    expect(root().style.getPropertyValue("--gw-ink")).toBe("#fedcba");
  });
});
describe("the letter count", () => {
  test("longest line, wide letters and capitals count more, rounded up", () => {
    expect(letters(["abc", "abcdef"])).toBe(6);
    expect(letters(["mm"])).toBe(3);
    expect(letters(["Åker"])).toBe(5);
    expect(letters([""])).toBe(1);
  });
});
