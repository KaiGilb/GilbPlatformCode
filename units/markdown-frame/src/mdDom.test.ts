import { describe, expect, it } from "vitest";
import { parseMarkdown } from "./mdParse";
import { buildDom, createBuilder } from "./mdDom";

describe("the page builder in slices", () => {
  const text = Array.from({ length: 4000 }, (_, i) => `## Heading ${i}\n\nSome *text* and [a link](https://a.example/${i}).\n`).join("\n");
  it("builds the same page in slices as at once, and a zero budget makes progress in small steps", () => {
    const tree = parseMarkdown(text)!.tree;
    const whole = document.createElement("div");
    whole.appendChild(buildDom(document, tree));
    const sliced = document.createElement("div");
    const b = createBuilder(document, tree, sliced);
    let steps = 0;
    // A budget of 0 ms stops at the first clock check (every 64 nodes), so it takes many steps and never loops forever.
    while (!b.step(0)) steps++;
    expect(steps).toBeGreaterThan(10);
    expect(sliced.innerHTML).toBe(whole.innerHTML);
  });
  it("is done at once for a small tree", () => {
    const tree = parseMarkdown("# hi")!.tree;
    const el = document.createElement("div");
    expect(createBuilder(document, tree, el).step(30)).toBe(true);
    expect(el.querySelector("h1")?.textContent).toBe("hi");
  });
});
