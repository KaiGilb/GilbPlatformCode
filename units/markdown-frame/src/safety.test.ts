// The page builder gets a tree, so a tree that a hostile file could never make is the sharper test: whatever properties and
// tags it holds, the page has no script, no event attribute and no javascript: address. (The ported markdown.test.ts pins the
// same from the Markdown side: raw HTML as text, bad links dropped.)
import { describe, expect, it } from "vitest";
import { buildDom } from "./mdDom";
import { MAX_DEPTH, MAX_NODES, type HNode } from "./mdCore";

const el = (tagName: string, properties: Record<string, unknown>, children: HNode[] = []): HNode => ({ type: "element", tagName, properties, children });
const text = (value: string): HNode => ({ type: "text", value });

describe("mdDom with a tree that carries hostile properties and tags", () => {
  const tree: HNode = {
    type: "root",
    children: [
      el("p", { onclick: "x()", onClick: "x()", onmouseover: "x()", onerror: "x()", style: "background:url(https://e.example/a)", id: "a" }, [text("hi")]),
      el("script", {}, [text("window.x=1")]),
      el("a", { href: "javascript:alert(1)", onclick: "x()" }, [text("bad link")]),
      el("a", { href: "https://ok.example/", onfocus: "x()" }, [text("good link")]),
      el("img", { src: "https://e.example/a.png", onerror: "x()", alt: "pic" }),
      el("ol", { start: 3, onclick: "x()" }, [el("li", { onclick: "x()" }, [text("one")])]),
      el("div", { dataCallout: "note", onclick: "x()", className: ["callout", "evil"] }, [text("c")]),
    ],
  };
  const page = document.createElement("div");
  page.appendChild(buildDom(document, tree));
  const all = [page, ...page.querySelectorAll("*")];

  it("has no script element", () => {
    expect(page.querySelector("script")).toBeNull();
    expect(page.textContent).toContain("hi");
  });
  it("has no attribute whose name starts with on, on any element", () => {
    const names = all.flatMap((e) => e.getAttributeNames()).filter((n) => /^on/i.test(n));
    expect(names).toEqual([]);
  });
  it("has no style attribute and no src attribute", () => {
    expect(all.flatMap((e) => e.getAttributeNames()).filter((n) => n === "style" || n === "src")).toEqual([]);
  });
  it("has no javascript: address in any attribute", () => {
    const values = all.flatMap((e) => e.getAttributeNames().map((n) => e.getAttribute(n) ?? ""));
    expect(values.filter((v) => /javascript:/i.test(v))).toEqual([]);
  });
  it("keeps the good link as a data attribute, never an href", () => {
    const links = [...page.querySelectorAll("a")];
    expect(links.map((a) => a.dataset.url)).toEqual(["https://ok.example/"]);
    expect(page.querySelector("[href]")).toBeNull();
  });
  it("copies only the allow-listed class names", () => {
    expect(page.querySelector(".callout")?.className).toBe("callout");
  });
});

describe("the limits of the tree", () => {
  it("stay as the source has them", () => {
    expect(MAX_DEPTH).toBe(60);
    expect(MAX_NODES).toBe(400_000);
  });
});
