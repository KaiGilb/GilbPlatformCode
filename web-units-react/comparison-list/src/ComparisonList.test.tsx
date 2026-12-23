import { describe, expect, test } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { readFileSync } from "node:fs";
import { ComparisonList } from "./index";

const draw = (node: React.ReactNode) => {
  const el = document.createElement("div");
  el.innerHTML = renderToStaticMarkup(node);
  return el;
};
const rows = [{ topic: "Speed", them: "Slow", us: "Fast" }, { topic: "Cost", them: "High", us: "Low" }];
const props = { rows, themLabel: "Typical result", usLabel: "Our result" };

describe("ComparisonList", () => {
  test("a list with one item per row: the topic is a heading, the two answers are paragraphs", () => {
    const el = draw(<ComparisonList {...props} />);
    expect(el.querySelectorAll("ul[role=list] > li")).toHaveLength(2);
    expect([...el.querySelectorAll("li:first-child > *")].map((n) => n.tagName)).toEqual(["H3", "P", "P"]);
  });
  test("each answer is read with its full column name; header, short labels and check are hidden", () => {
    const el = draw(<ComparisonList {...props} themShort="Typical:" usShort="Ours:" />);
    for (const hidden of el.querySelectorAll("[aria-hidden=true]")) hidden.remove();
    expect(el.querySelector("li")!.textContent).toBe("SpeedTypical result: SlowOur result: Fast");
    expect(el.textContent).not.toContain("Ours:");
  });
  test("the short labels are left out when not given", () => {
    expect(draw(<ComparisonList {...props} />).querySelector(".gw-compare-short")).toBeNull();
  });
  test("the topic's heading level is the host's to set", () => {
    expect(draw(<ComparisonList {...props} headingLevel={2} />).querySelectorAll("h2")).toHaveLength(2);
  });
  test("row attributes go on the header and every row", () => {
    expect(draw(<ComparisonList {...props} rowAttrs={{ "data-reveal": "" }} />).querySelectorAll("[data-reveal]")).toHaveLength(3);
  });
  test("no rows draws nothing", () => {
    expect(draw(<ComparisonList {...props} rows={[]} />).innerHTML).toBe("");
  });
  test("text is drawn as text, not as markup", () => {
    const el = draw(<ComparisonList {...props} rows={[{ topic: "<b>x</b>", them: "<img>", us: "y" }]} />);
    expect(el.querySelector("b, img")).toBeNull();
    expect(el.textContent).toContain("<b>x</b>");
  });
  test("the wide layout starts at 768 px; the accent fallback is the neutral one", () => {
    const css = readFileSync("src/comparison-list.css", "utf8");
    expect([...css.matchAll(/min-width: (\d+px)/g)].map((m) => m[1])).toEqual(["768px"]);
    for (const m of css.matchAll(/--site-block-accent, (#[0-9a-f]+)/g)) expect(m[1]).toBe("#2563eb");
  });
});
