import { describe, expect, test } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { readFileSync } from "node:fs";
import { Faq, faqPageData } from "./index";

const draw = (node: React.ReactNode) => {
  const el = document.createElement("div");
  el.innerHTML = renderToStaticMarkup(node);
  return el;
};
const items = [{ q: "Cost?", a: "Little." }, { q: "Time?", a: "A week." }];

describe("Faq", () => {
  test("each item is a closed native details whose summary is the question; every answer is in the HTML", () => {
    const el = draw(<Faq items={items} />);
    expect([...el.querySelectorAll("details")].map((d) => d.open)).toEqual([false, false]);
    expect([...el.querySelectorAll("summary")].map((s) => s.firstChild!.textContent)).toEqual(["Cost?", "Time?"]);
    expect([...el.querySelectorAll("p")].map((p) => p.textContent)).toEqual(["Little.", "A week."]);
  });
  test("the sign is two bars with no text, hidden from screen readers; no summary has a style", () => {
    for (const icon of [undefined, "plus-minus"] as const) {
      for (const summary of draw(<Faq items={items} icon={icon} />).querySelectorAll("summary")) {
        const sign = summary.querySelector("span")!;
        expect([sign.getAttribute("aria-hidden"), sign.textContent, sign.classList.contains("gw-faq-bars")]).toEqual(["true", "", true]);
        expect(sign.classList.contains("gw-faq-minus")).toBe(icon === "plus-minus");
        expect(summary.hasAttribute("style")).toBe(false);
      }
    }
  });
  test("scrollMarginTop is put on every summary", () => {
    const all = [...draw(<Faq items={items} scrollMarginTop="80px" />).querySelectorAll("summary")];
    expect(all.map((s) => s.style.scrollMarginTop)).toEqual(["80px", "80px"]);
  });
  test("the heading is an h2, drawn only when given", () => {
    expect(draw(<Faq items={items} />).querySelector("h2")).toBeNull();
    expect(draw(<Faq heading="Q" items={items} />).querySelector("h2")!.textContent).toBe("Q");
  });
  test("openFirst opens the first question only, also when the questions are in groups", () => {
    const opened = (el: HTMLElement) => [...el.querySelectorAll("details")].map((d) => d.open);
    expect(opened(draw(<Faq items={items} openFirst />))).toEqual([true, false]);
    expect(opened(draw(<Faq groups={[{ heading: "A", items }, { heading: "B", items }]} openFirst />))).toEqual([true, false, false, false]);
    expect(opened(draw(<Faq items={items} groups={[{ heading: "A", items }]} openFirst />))).toEqual([true, false, false, false]);
  });
  test("group headings sit one level under the heading, or take its level without one", () => {
    const groups = [{ heading: "Money", items }];
    expect(draw(<Faq heading="Q" groups={groups} />).querySelector("h3")!.textContent).toBe("Money");
    expect(draw(<Faq groups={groups} />).querySelector("h2")!.textContent).toBe("Money");
    expect(draw(<Faq groups={groups} />).querySelectorAll(".gw-faq-list")).toHaveLength(1);
  });
  test("faqPageData lists every question of items and groups, and the part draws none of it", () => {
    const data = faqPageData([items[0]!, { heading: "G", items: [items[1]!] }]);
    expect(data["@type"]).toBe("FAQPage");
    expect(data.mainEntity.map((q) => [q.name, q.acceptedAnswer.text])).toEqual([["Cost?", "Little."], ["Time?", "A week."]]);
    expect(draw(<Faq items={items} />).querySelector("script")).toBeNull();
  });
  test("open: a cross by default, a minus with plus-minus; no motion when reduced", () => {
    const css = readFileSync("src/faq.css", "utf8");
    expect(css).toContain(".gw-faq-item[open] .gw-faq-sign { transform: rotate(45deg); }");
    expect(css).toContain(".gw-faq-item[open] .gw-faq-minus { transform: none; }");
    expect(css).toContain(".gw-faq-item[open] .gw-faq-minus::after { transform: rotate(0deg); }");
    expect(css).toContain("@media (prefers-reduced-motion: reduce) { .gw-faq-sign, .gw-faq-bars::after { transition: none; } }");
  });
});

test("align and headingLevel", () => {
  const el = draw(<Faq heading="Q" items={items} align="center" headingLevel={3} />);
  expect(el.firstElementChild!.className).toBe("gw-faq gw-faq-align-center");
  expect(el.querySelector("h3")!.textContent).toBe("Q");
});
