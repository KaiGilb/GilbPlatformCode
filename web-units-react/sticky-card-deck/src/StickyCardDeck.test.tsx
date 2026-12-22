// The Vue unit's StickyCardDeck.test.ts and neutralAccent.test.ts, for the React part.
import { afterEach, describe, expect, test } from "vitest";
import { cleanup, render } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { StickyCardDeck, type StickyCardDeckProps } from "./index";

const CSS = readFileSync(join(process.cwd(), "src", "deck.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/\s+/g, " ");
afterEach(cleanup);
const STEPS = [{ title: "Meet", body: "We talk.", tag: "Meeting 1" }, { title: "Build", body: "We build." }, { title: "Launch", body: "You own it." }];
const draw = (props: Partial<StickyCardDeckProps> = {}) => render(<StickyCardDeck steps={STEPS} {...props} />);
const all = (s: string) => [...document.querySelectorAll<HTMLElement>(s)];

describe("StickyCardDeck", () => {
  test("one article per step: tag when given, a hidden number, an h3 title and the paragraph", () => {
    draw();
    const cards = all("article.gw-deck-card");
    expect(cards).toHaveLength(3);
    expect(cards[0]!.querySelector(".gw-deck-pill")!.textContent).toBe("Meeting 1");
    expect(cards[1]!.querySelector(".gw-deck-pill")).toBeNull();
    expect(cards[2]!.querySelector("h3")!.textContent).toBe("Launch");
    expect(cards[2]!.querySelector(".gw-deck-num")!.textContent).toBe("03");
    expect(cards[2]!.querySelector(".gw-deck-num")!.getAttribute("aria-hidden")).toBe("true");
    expect(cards[2]!.querySelector(".gw-deck-body")!.textContent).toBe("You own it.");
  });
  test("each card pins a little lower, and is driven by the next one; the last by none", () => {
    draw();
    const cards = all(".gw-deck-card");
    expect(cards.map((c) => c.style.getPropertyValue("--gw-deck-i"))).toEqual(["0", "1", "2"]);
    expect(cards.map((c) => c.getAttribute("style"))).toEqual([
      expect.stringContaining("view-timeline-name: --gw-deck-0; --gw-deck-next: --gw-deck-1"),
      expect.stringContaining("view-timeline-name: --gw-deck-1; --gw-deck-next: --gw-deck-2"),
      expect.stringContaining("view-timeline-name: --gw-deck-2"),
    ]);
    expect(cards.map((c) => c.classList.contains("gw-deck-covered"))).toEqual([true, true, false]);
    expect(all(".gw-deck-veil")).toHaveLength(2);
    expect(document.querySelector<HTMLElement>(".gw-deck")!.getAttribute("style")).toContain("timeline-scope: --gw-deck-0, --gw-deck-1, --gw-deck-2");
  });
  test("the rail is real links, named by number and title, each to a place just before its card", () => {
    draw();
    const nav = document.querySelector("nav")!;
    expect(nav.getAttribute("aria-label")).toBe("Steps");
    expect(nav.getAttribute("aria-hidden")).toBeNull();
    const links = all(".gw-deck-tick") as HTMLAnchorElement[];
    expect(links.map((a) => a.getAttribute("aria-label"))).toEqual(["01 Meet", "02 Build", "03 Launch"]);
    links.forEach((a, i) => {
      const target = document.getElementById(a.getAttribute("href")!.slice(1))!;
      expect(target.className).toBe("gw-deck-anchor");
      expect(target.nextElementSibling).toBe(all(".gw-deck-card")[i]);
    });
  });
  test("two decks on a page have different link targets", () => {
    render(<><StickyCardDeck steps={STEPS} /><StickyCardDeck steps={STEPS} /></>);
    const ids = all(".gw-deck-anchor").map((a) => a.id);
    expect(new Set(ids).size).toBe(6);
  });
  test("one card: nothing covers it, so no rail and no veil", () => {
    draw({ steps: [STEPS[0]!] });
    expect(document.querySelector("nav")).toBeNull();
    expect(document.querySelector(".gw-deck-veil")).toBeNull();
    expect(document.querySelector(".gw-deck-covered")).toBeNull();
  });
  test("card replaces the default content and gets the step, index and number", () => {
    draw({ card: ({ step, index, number }) => <div className="mine">{`${number}-${index}-${step.title}`}</div> });
    expect(all(".mine").map((e) => e.textContent)).toEqual(["01-0-Meet", "02-1-Build", "03-2-Launch"]);
    expect(document.querySelector(".gw-deck-title")).toBeNull();
    expect(all(".gw-deck-veil")).toHaveLength(2);
  });
  test("content attributes go on the tag row, title row and paragraph", () => {
    draw({ contentAttrs: { "data-mark": "" } });
    expect(all("[data-mark]")).toHaveLength(1 + 3 + 3);
  });
  test("headingLevel, railLabel, scaleBack and veil", () => {
    draw({ headingLevel: 2, railLabel: "Stages", scaleBack: 0.1, veil: 0.5 });
    expect(all("h2")).toHaveLength(3);
    expect(document.querySelector("nav")!.getAttribute("aria-label")).toBe("Stages");
    const style = document.querySelector<HTMLElement>(".gw-deck")!.style;
    expect([style.getPropertyValue("--gw-deck-scale"), style.getPropertyValue("--gw-deck-veil")]).toEqual(["0.9", "0.5"]);
  });
  test("pinning needs a screen that is high enough and no reduced motion; otherwise a list", () => {
    expect(CSS).toContain(".gw-deck-card { position: relative;");
    const pinned = CSS.indexOf("position: sticky");
    const media = CSS.lastIndexOf("@media screen and (prefers-reduced-motion: no-preference) and (min-height: 32.01rem)", pinned);
    expect(media).toBeGreaterThan(-1);
    expect(CSS.slice(0, media)).not.toContain("sticky");
    expect(CSS).not.toContain("overflow: auto");
  });
  test("a card with the keyboard's focus comes to the front without its veil", () => {
    expect(CSS).toContain(".gw-deck-card:has(:focus-visible) { z-index: 1; }");
    expect(CSS).toContain(".gw-deck-covered:has(:focus-visible) > .gw-deck-veil { animation: none; }");
  });
  test("cover: from the next card 70 % of the screen plus 140 px down until 140 px", () => {
    expect(CSS).toContain("animation-range: cover calc(30vh - 140px) cover calc(100vh - 140px);");
  });
  test("rail links are 44 px, and their muted colour is at full strength", () => {
    expect(CSS).toContain("width: 2.75rem; height: 2.75rem;");
    expect(CSS).toContain("text-decoration: none; color: var(--site-block-muted, #4b5563);");
  });
  test("every accent fallback is the neutral #2563eb", () => {
    const fallbacks = [...CSS.matchAll(/var\(--site-block-accent,\s*([^)]*)\)/g)].map((m) => m[1]);
    expect(new Set(fallbacks)).toEqual(new Set(["#2563eb"]));
  });
});
