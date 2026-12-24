import { afterEach, describe, expect, test } from "vitest";
import { cleanup, render } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { BigWords } from "./index";

const all = (s: string) => [...document.querySelectorAll<HTMLElement>(s)];
const section = () => all(".gw-words")[0]!;
const variable = (e: HTMLElement, name: string) => e.style.getPropertyValue(name);
afterEach(cleanup);

describe("paragraph", () => {
  test("each word is its own span, in order, and the text reads as written", () => {
    render(<BigWords text={"Clay from  the hill."} />);
    expect(all(".gw-words-word").map((w) => [w.textContent, variable(w, "--gw-at")])).toEqual([["Clay ", "0"], ["from ", "1"], ["the ", "2"], ["hill. ", "3"]]);
    expect(variable(all(".gw-words-text")[0]!, "--gw-count")).toBe("4");
    expect(all(".gw-words-text")[0]!.textContent).toBe("Clay from the hill. ");
  });
  test("a label, a heading only when asked, and a tiny picture", () => {
    render(<BigWords text="A b." label="About" />);
    expect(all("h2")).toHaveLength(0);
    cleanup();
    render(<BigWords text="A b." label="About" headingLevel={2} image="/a.svg" imageAlt="Jug" priority />);
    expect(all("h2").map((h) => h.textContent)).toEqual(["About"]);
    expect(all(".gw-words-picture img").map((i) => [i.getAttribute("alt"), i.getAttribute("loading")])).toEqual([["Jug", "eager"]]);
  });
});

describe("number", () => {
  test("the number, the sentence and the source; the size counts figures wide", () => {
    render(<BigWords look="number" value="4 200" text="pots." source="Ledger." sourceTo="/l/" />);
    expect(all(".gw-words-value")[0]!.textContent).toBe("4 200");
    expect(all("a").map((a) => [a.textContent, a.getAttribute("href")])).toEqual([["Ledger.", "/l/"]]);
    expect(variable(section(), "--gw-letters")).toBe("6");
  });
});

describe("quote", () => {
  test("who and role stand in the caption of the quote's figure", () => {
    render(<BigWords look="quote" text="Good bread." who="Ada" role="Baker" />);
    expect(all("figure > blockquote")).toHaveLength(1);
    expect(all("figure > figcaption")[0]!.textContent).toBe("Ada, Baker");
    expect(all(".gw-words-free")[0]!.textContent).toBe("Good bread.");
  });
  test("your lines are kept, with a space between them, and the phone has its own", () => {
    render(<BigWords look="quote" lines={["Nobody packs", "like them"]} phoneLines={["Nobody", "packs like", "them"]} />);
    expect(all(".gw-words-line.gw-words-wide").map((l) => l.textContent)).toEqual(["Nobody packs", "like them"]);
    expect(all(".gw-words-line.gw-words-narrow").map((l) => l.textContent)).toEqual(["Nobody", "packs like", "them"]);
    expect(all(".gw-words-set")[0]!.textContent).toBe("Nobody packs like themNobody packs like them");
    expect([variable(section(), "--gw-letters"), variable(section(), "--gw-phone-letters")]).toEqual(["14", "11"]);
  });
  test("phone lines alone: the wide screen wraps the whole quote", () => {
    render(<BigWords look="quote" text="One two three." phoneLines={["One two", "three."]} />);
    expect(all("span.gw-words-wide").map((l) => l.textContent)).toEqual(["One two three."]);
  });
  test("a longer quote is set smaller", () => {
    for (const [n, size] of [[30, "short"], [80, "middle"], [140, "long"]] as const) {
      cleanup();
      render(<BigWords look="quote" text={"a ".repeat(n / 2)} />);
      expect(all(".gw-words-figure")[0]!.classList.contains(`gw-words-${size}`)).toBe(true);
    }
  });
});

describe("grounds and light", () => {
  test("your own color and ink", () => {
    render(<BigWords text="a" ground="#f2c9b8" ink="#2a1510" />);
    expect([section().className.includes("gw-words-on-"), variable(section(), "--gw-words-bg"), variable(section(), "--gw-words-fg")]).toEqual([false, "#f2c9b8", "#2a1510"]);
  });
  test("words are dimmed before they light up only on the page and ink grounds", () => {
    const css = readFileSync("src/words.css", "utf8");
    expect(css).toContain("var(--gw-words-dim, var(--gw-words-strength, 1))");
    expect(css).toContain(".gw-words-on-page { --gw-words-strength: 0.66; }");
    expect(css).not.toMatch(/on-accent \{[^}]*strength/);
  });
});
