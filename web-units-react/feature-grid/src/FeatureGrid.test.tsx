import { describe, expect, test } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { FeatureGrid } from "./index";

const draw = (node: React.ReactNode) => {
  const el = document.createElement("div");
  el.innerHTML = renderToStaticMarkup(node);
  return el;
};
const features = [{ title: "One", description: "First.", icon: "*" }, { title: "Two", description: "Second." }];
const many = (n: number) => Array.from({ length: n }, (_, i) => ({ title: `T${i}`, description: "d" }));

describe("FeatureGrid", () => {
  test("one tile per feature, in order, each with an h3 title under the heading and its line", () => {
    const el = draw(<FeatureGrid heading="Why" features={features} />);
    expect([...el.querySelectorAll("h3")].map((h) => h.textContent)).toEqual(["One", "Two"]);
    expect([...el.querySelectorAll(".gw-features-text")].map((p) => p.textContent)).toEqual(["First.", "Second."]);
    expect(el.querySelector("h2")!.textContent).toBe("Why");
    expect(el.querySelector(".gw-features-grid")!.className).toBe("gw-features-grid");
  });
  test("without a heading the titles take its level, so none is skipped", () => {
    const el = draw(<FeatureGrid features={features} />);
    expect(el.querySelectorAll("h2")).toHaveLength(2);
    expect(el.querySelector("h3")).toBeNull();
  });
  test("the icon shows only when given, hidden from screen readers", () => {
    const icons = draw(<FeatureGrid features={features} />).querySelectorAll(".gw-features-icon");
    expect(icons).toHaveLength(1);
    expect(icons[0]!.getAttribute("aria-hidden")).toBe("true");
  });
  test("an empty list draws an empty grid, not an error", () => {
    expect(draw(<FeatureGrid features={[]} />).querySelector(".gw-features-grid")!.children).toHaveLength(0);
  });
  test("a picture per item: an address, or the site's own", () => {
    const el = draw(<FeatureGrid features={[{ title: "a", description: "b", image: "/a.jpg" }, { title: "c", description: "d", picture: <img src="/own.webp" alt="Own" /> }]} />);
    const [a, b] = el.querySelectorAll("img");
    expect([a!.getAttribute("src"), a!.getAttribute("alt"), a!.getAttribute("loading")]).toEqual(["/a.jpg", "", "lazy"]);
    expect(b!.parentElement!.className).toBe("gw-features-picture");
  });
  test("priority loads the first row's pictures at once, the first of them first", () => {
    const five = Array.from({ length: 5 }, (_, i) => ({ title: `t${i}`, description: "d", image: `/${i}.jpg` }));
    const read = (el: Element) => [...el.querySelectorAll("img")].map((i) => `${i.getAttribute("loading")}:${i.getAttribute("fetchpriority") ?? ""}`);
    expect(read(draw(<FeatureGrid features={five} priority />))).toEqual(["eager:high", "eager:", "eager:", "lazy:", "lazy:"]);
    expect(read(draw(<FeatureGrid features={five} layout="rows" priority />))).toEqual(["eager:high", "lazy:", "lazy:", "lazy:", "lazy:"]);
    expect(read(draw(<FeatureGrid features={five} />))).toEqual(Array(5).fill("lazy:"));
  });
  test("layouts", () => {
    expect(draw(<FeatureGrid features={features} layout="plain" />).firstElementChild!.className).toContain("gw-features-plain");
    const rows = draw(<FeatureGrid features={features} layout="rows" columns="auto" />);
    expect(rows.firstElementChild!.className).toContain("gw-features-rows");
    expect(rows.querySelector(".gw-features-grid")!.className).toBe("gw-features-grid");
  });
  test.each([[1, "one"], [2, "thirds even tail-2"], [4, "thirds even tail-4"], [5, "thirds tail-2"], [6, "thirds even"], [7, "thirds tail-4"]])(
    "columns auto with %i points", (n, expected) => {
      const c = draw(<FeatureGrid features={many(n)} columns="auto" />).querySelector(".gw-features-grid")!.className;
      expect(c.replace(/gw-features-/g, "")).toBe(`grid auto ${expected}`);
    });
});

test("align and headingLevel", () => {
  const el = draw(<FeatureGrid heading="h" features={features} align="start" headingLevel={3} />);
  expect(el.firstElementChild!.className).toBe("gw-features gw-features-align-start");
  expect(el.querySelector("h3")!.textContent).toBe("h");
  expect(el.querySelectorAll("h4")).toHaveLength(2);
});
