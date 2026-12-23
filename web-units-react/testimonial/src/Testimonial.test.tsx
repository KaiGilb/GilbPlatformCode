import { describe, expect, test } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { Testimonial, Testimonials } from "./index";

const draw = (node: React.ReactNode) => {
  const el = document.createElement("div");
  el.innerHTML = renderToStaticMarkup(node);
  return el;
};
const props = { quote: "They had our site live in a week.", author: "Ana Silva" };
const many = (n: number) => Array.from({ length: n }, (_, i) => ({ quote: "Good.", author: `P${i}` }));

describe("Testimonial", () => {
  test("the quote is a blockquote between curly quotes, with the author's name", () => {
    const el = draw(<Testimonial {...props} />);
    expect(el.querySelector("blockquote")!.textContent).toBe("“They had our site live in a week.”");
    expect(el.querySelector(".gw-testimonial-author")!.textContent).toBe("Ana Silva");
    expect(el.querySelector(".gw-testimonial-role")).toBeNull();
    expect(el.querySelector("img")).toBeNull();
    expect(el.firstElementChild!.className).toBe("gw-testimonial");
  });
  test("role and picture show when given; the picture is 40 x 40 with the author's name as alt", () => {
    const el = draw(<Testimonial {...props} role="Founder" avatar="/ana.jpg" />);
    expect(el.querySelector(".gw-testimonial-role")!.textContent).toBe("Founder");
    const img = el.querySelector("img")!;
    expect([img.getAttribute("src"), img.getAttribute("alt"), img.getAttribute("width"), img.getAttribute("height")]).toEqual(["/ana.jpg", "Ana Silva", "40", "40"]);
    expect(img.parentElement!.className).toBe("gw-testimonial-by");
  });
  test("the site's own picture is drawn instead of the avatar", () => {
    const el = draw(<Testimonial {...props} avatar="/a.jpg" picture={<img src="/own.webp" alt="Ana" />} />);
    expect([...el.querySelectorAll("img")].map((i) => i.getAttribute("src"))).toEqual(["/own.webp"]);
  });
  test("card and side layouts; side puts the picture before the quote and needs one", () => {
    expect(draw(<Testimonial {...props} layout="card" />).firstElementChild!.className).toContain("gw-testimonial-card");
    const side = draw(<Testimonial {...props} avatar="/a.jpg" layout="side" />).firstElementChild!;
    expect(side.className).toContain("gw-testimonial-side");
    expect(side.firstElementChild!.tagName).toBe("IMG");
    expect(draw(<Testimonial {...props} layout="side" />).firstElementChild!.className).toBe("gw-testimonial");
  });
});

describe("Testimonials", () => {
  const grid = (n: number, columns?: 1 | 2 | 3) => draw(<Testimonials items={many(n)} columns={columns} />).querySelector(".gw-testimonial-grid")!.className.replace(/gw-testimonial-/g, "");
  test.each([
    [1, undefined, "grid one"], [2, undefined, "grid thirds even tail-2"], [3, undefined, "grid thirds"],
    [4, undefined, "grid thirds even tail-4"], [5, undefined, "grid thirds tail-2"], [7, undefined, "grid thirds tail-4"],
    [4, 2, "grid pairs"], [3, 2, "grid one"], [6, 1, "grid one"],
  ] as const)("%i quotes, at most %s in a row", (n, columns, expected) => {
    expect(grid(n, columns)).toBe(expected);
  });
  test("every quote is drawn, as cards by default, under an h2 or the level asked for", () => {
    const el = draw(<Testimonials heading="Said" items={many(3)} />);
    expect(el.querySelectorAll("blockquote")).toHaveLength(3);
    expect(el.querySelectorAll(".gw-testimonial-card")).toHaveLength(3);
    expect(el.querySelector("h2")!.textContent).toBe("Said");
    expect(draw(<Testimonials heading="Said" headingLevel={3} items={many(1)} />).querySelector("h3")).not.toBeNull();
  });
});

test("the list's heading is centred unless align says start", () => {
  expect(draw(<Testimonials items={many(2)} />).firstElementChild!.className).toBe("gw-testimonial-list");
  expect(draw(<Testimonials items={many(2)} align="start" />).firstElementChild!.className).toContain("gw-testimonial-align-start");
});
