// The React components and the build-time plugin: what a page holds with scripts off.
import { cleanup, render } from "@testing-library/react";
import { act, type ReactElement } from "react";
import { hydrateRoot } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { $, $$, dialog, stubBrowser, until } from "../test/helpers";
import { ImageLightbox } from "./ImageLightbox";
import { LightboxScope } from "./LightboxScope";
import { rehypeLightbox } from "./rehype";
import * as viewer from "./viewer";

beforeEach(stubBrowser);
afterEach(() => { cleanup(); viewer.close(); document.body.innerHTML = ""; vi.unstubAllGlobals(); });
const server = (el: ReactElement) => { document.body.innerHTML = renderToString(el); };

describe("one picture", () => {
  test("with scripts off it is a link to the large file, around the picture with all its attributes", () => {
    server(<ImageLightbox src="/a.jpg" fullSrc="/a-large.jpg" alt="A tree" width={10} height={20} loading="eager" className="r" />);
    const a = $("a")!;
    expect([a.getAttribute("href"), a.getAttribute("data-full"), a.getAttribute("aria-label")]).toEqual(["/a-large.jpg", "/a-large.jpg", "A tree, open larger"]);
    const img = a.querySelector("img")!;
    expect([img.getAttribute("src"), img.getAttribute("width"), img.getAttribute("loading"), img.className]).toEqual(["/a.jpg", "10", "eager", "r"]);
  });
  test("the site's own picture is drawn", () => {
    server(<ImageLightbox alt="A tree" fullSrc="/big.jpg" picture={<picture><img src="/s.jpg" alt="A tree" /></picture>} />);
    expect($("a picture img")).not.toBeNull();
    expect($("a")!.getAttribute("href")).toBe("/big.jpg");
  });
  test.each([["no alt text", { alt: "" }], ["disabled", { alt: "x", disabled: true }]])("%s: a plain picture", (_n, props) => {
    server(<ImageLightbox src="/a.jpg" {...props} />);
    expect($("a")).toBeNull();
    expect($("img")).not.toBeNull();
  });
  test("the options travel as data attributes", () => {
    server(<ImageLightbox src="/a.jpg" alt="x" caption="C" group="g" showCaption={false} altAsCaption maxZoom={2} words={{ close: "Lukk", open: "større" }} />);
    const d = $("a")!.dataset;
    expect([d.caption, d.lightboxGroup, d.noCaption, d.altCaption, d.maxZoom, JSON.parse(d.words!).close]).toEqual(["C", "g", "", "", "2", "Lukk"]);
    expect($("a")!.getAttribute("aria-label")).toBe("x, større");
  });
  test("where React runs, a click opens the viewer and the group is one set", async () => {
    render(<><ImageLightbox src="/a.jpg" alt="A" group="g" /><ImageLightbox src="/b.jpg" alt="B" group="g" /><ImageLightbox src="/c.jpg" alt="C" /></>);
    $("img")!.click();
    await until(dialog);
    expect($(".gw-box-count")!.textContent).toBe("1 of 2");
  });
});

describe("an article", () => {
  test("adds no box, and in the server's HTML the pictures are untouched", () => {
    server(<LightboxScope><img src="/a.jpg" alt="A" /></LightboxScope>);
    expect($("div")!.className).toBe("gw-box-scope");
    expect($("img")!.attributes).toHaveLength(2);
  });
  test("where React runs, plain pictures and linked ones form one set; unmounting closes the viewer", async () => {
    const r = render(<LightboxScope><img id="p" src="/a.jpg" alt="A" /><ImageLightbox src="/b.jpg" alt="B" /></LightboxScope>);
    await until(() => $("#p")!.getAttribute("role") === "link");
    $("a img")!.click();
    await until(dialog);
    expect($(".gw-box-count")!.textContent).toBe("2 of 2");
    expect($$("dialog")).toHaveLength(1);
    r.unmount();
    expect(dialog()).toBeNull();
  });
  test("the server's HTML hydrates with no mismatch", async () => {
    const el = <LightboxScope><ImageLightbox src="/a.jpg" alt="A" /></LightboxScope>;
    const host = document.createElement("div");
    host.innerHTML = renderToString(el);
    document.body.appendChild(host);
    const errors: unknown[] = [];
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const spy = vi.spyOn(console, "error").mockImplementation((...a) => { errors.push(a); });
    const root = await act(async () => hydrateRoot(host, el, { onRecoverableError: (e) => errors.push(e) }));
    expect(errors).toEqual([]);
    await act(async () => root.unmount());
    spy.mockRestore();
  });
});

test("rehypeLightbox links each picture to its file, and leaves decoration, opt-outs and linked pictures", () => {
  const img = (src: string, alt: string, more = {}) => ({ type: "element", tagName: "img", properties: { src, alt, ...more }, children: [] });
  const box = (tagName: string, children: object[], properties: object = {}) => ({ type: "element", tagName, properties, children });
  const tree = { type: "root", children: [box("p", [img("/a.jpg", "A")]), img("/d.jpg", ""), img("/o.jpg", "O", { dataLightbox: "off" }), box("div", [img("/o2.jpg", "O")], { dataLightbox: "off" }), box("a", [img("/l.jpg", "L")])] };
  rehypeLightbox()(tree as never);
  const made = (tree.children[0] as ReturnType<typeof box>).children[0] as ReturnType<typeof box>;
  expect([made.tagName, made.properties]).toEqual(["a", { href: "/a.jpg", dataLightbox: "", ariaLabel: "A, open larger" }]);
  expect(JSON.stringify(tree).match(/"tagName":"a"/g)).toHaveLength(2);
});
