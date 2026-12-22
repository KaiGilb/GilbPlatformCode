import { describe, expect, test } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { readFileSync } from "node:fs";
import { BlogPostCard } from "./index";

const draw = (node: React.ReactNode) => {
  const el = document.createElement("div");
  el.innerHTML = renderToStaticMarkup(node);
  return el;
};
const props = { title: "Hello", to: "/blog/hello/" };

describe("BlogPostCard", () => {
  test("one link to the post, in the title's h3, covering the card", () => {
    const el = draw(<BlogPostCard {...props} excerpt="A line." image="/a.jpg" tags={["x"]} />);
    const links = el.querySelectorAll("a, button, [tabindex]");
    expect(links).toHaveLength(1);
    expect([links[0]!.getAttribute("href"), links[0]!.textContent, links[0]!.parentElement!.tagName]).toEqual(["/blog/hello/", "Hello", "H3"]);
    expect(readFileSync("src/blog-post-card.css", "utf8")).toContain('.gw-post-link::after { content: ""; position: absolute; inset: 0; }');
  });
  test("the date is written month/day/year in UTC by default, or by formatDate", () => {
    expect(draw(<BlogPostCard {...props} date="2026-05-28" />).querySelector("time")!.textContent).toBe("5/28/2026");
    expect(draw(<BlogPostCard {...props} date="2026-05-28" formatDate={(d) => `on ${d}`} />).querySelector("time")!.textContent).toBe("on 2026-05-28");
    expect(draw(<BlogPostCard {...props} />).querySelector(".gw-post-date")).toBeNull();
  });
  test("reading time and tags show only when given", () => {
    const el = draw(<BlogPostCard {...props} date="2026-05-28" readingTime="3 min" tags={["a", "b"]} />);
    expect(el.querySelector(".gw-post-date")!.textContent).toBe("5/28/2026 · 3 min");
    expect([...el.querySelectorAll("li")].map((l) => l.textContent)).toEqual(["a", "b"]);
    expect(draw(<BlogPostCard {...props} tags={[]} />).querySelector("ul")).toBeNull();
  });
  test("the cover loads lazily with the title as alt; an empty alt is kept; the site's picture replaces it", () => {
    const img = draw(<BlogPostCard {...props} image="/a.jpg" />).querySelector("img")!;
    expect([img.getAttribute("alt"), img.getAttribute("loading")]).toEqual(["Hello", "lazy"]);
    expect(draw(<BlogPostCard {...props} image="/a.jpg" imageAlt="" />).querySelector("img")!.getAttribute("alt")).toBe("");
    expect(draw(<BlogPostCard {...props} image="/a.jpg" picture={<img src="/own.webp" alt="" />} />).querySelector("img")!.getAttribute("src")).toBe("/own.webp");
  });
  test("a host link component gets the route as `to`", () => {
    const Fake = ({ to, ...rest }: { to: string }) => <a data-to={to} {...rest} />;
    expect(draw(<BlogPostCard {...props} linkComponent={Fake} />).querySelector("a")!.getAttribute("data-to")).toBe("/blog/hello/");
  });
  test("layouts and heading level", () => {
    expect(draw(<BlogPostCard {...props} />).querySelector("article")!.className).toBe("gw-post");
    expect(draw(<BlogPostCard {...props} layout="row" image="/a.jpg" />).querySelector("article")!.className).toBe("gw-post gw-post-row gw-post-has-image");
    expect(draw(<BlogPostCard {...props} layout="featured" headingLevel={2} />).querySelector("h2")).not.toBeNull();
  });
});
