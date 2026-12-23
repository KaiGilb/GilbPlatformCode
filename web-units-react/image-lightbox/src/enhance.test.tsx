// The starter script: what opens, when the viewer is fetched, and what happens when it cannot be.
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { $, $$, asked, dialog, stubBrowser, tick, until } from "../test/helpers";
import { enhanceImageLightbox, enhanceImageLightboxes } from "./enhance";
import * as viewer from "./viewer";

const article = `<article data-enhance="image-lightbox">
  <figure><img id="a" src="/a.jpg" alt="A tree"><figcaption>A tree in a field</figcaption></figure>
  <img id="none" src="/n.jpg" alt="">
  <img id="space" src="/s.jpg" alt="   ">
  <img id="off" src="/o.jpg" alt="Left out" data-lightbox="off">
  <div data-lightbox="off"><img id="offparent" src="/o2.jpg" alt="Left out too"></div>
  <a href="/elsewhere"><img id="linked" src="/l.jpg" alt="A link of its own"></a>
  <a id="b" href="/b-large.jpg" data-lightbox><img src="/b.jpg" alt="A boat"></a>
  <p id="text">Words</p>
</article>`;
beforeEach(() => { stubBrowser(); document.body.innerHTML = article; });
afterEach(() => { viewer.close(); document.body.innerHTML = ""; });
const fake = () => ({ open: vi.fn(), close: vi.fn() });
const root = () => $("article")!;

describe("what opens", () => {
  test("a picture with alt text is a link to a screen reader, with a tab stop and a name that says what it does; others are left", () => {
    enhanceImageLightboxes();
    const a = $("#a")!;
    expect([a.getAttribute("role"), a.tabIndex, a.getAttribute("aria-label"), a.getAttribute("aria-haspopup")]).toEqual(["link", 0, "A tree, open larger", "dialog"]);
    for (const id of ["none", "space", "off", "offparent", "linked"]) expect($("#" + id)!.hasAttribute("role"), id).toBe(false);
    expect($("#b img")!.hasAttribute("role")).toBe(false);
    expect(root().hasAttribute("data-gw-ready")).toBe(true);
  });
  test("the word for open comes from the data attribute", () => {
    root().dataset.words = JSON.stringify({ open: "vis større" });
    enhanceImageLightboxes();
    expect($("#a")!.getAttribute("aria-label")).toBe("A tree, vis større");
  });
  test("a picture laid out under 24 px stays plain; 24 does not; one with no layout is not counted as small", async () => {
    const size = (w: number) => { for (const p of ["offsetWidth", "offsetHeight"]) Object.defineProperty($("#a")!, p, { value: w, configurable: true }); };
    size(23);
    enhanceImageLightboxes();
    expect($("#a")!.hasAttribute("role")).toBe(false);
    size(24);
    $("#a")!.setAttribute("alt", "A tree!");
    await until(() => $("#a")!.hasAttribute("role"));
  });
  test("it follows changes: alt removed and added, opt-out added, pictures added later", async () => {
    enhanceImageLightboxes();
    const a = $("#a")!;
    a.setAttribute("alt", "");
    await until(() => !a.hasAttribute("role"));
    a.setAttribute("alt", "A tree");
    await until(() => a.hasAttribute("role"));
    a.closest("figure")!.setAttribute("data-lightbox", "off");
    await until(() => !a.hasAttribute("role"));
    root().insertAdjacentHTML("beforeend", '<img id="late" src="/late.jpg" alt="Late">');
    await until(() => $("#late")!.getAttribute("role") === "link");
  });
});

describe("the viewer is fetched only when a picture is reached", () => {
  test("nothing on load, nor over text or a picture that does not open", () => {
    const load = vi.fn(async () => fake());
    enhanceImageLightbox(root(), { load });
    for (const sel of ["#text", "#none", "#off"]) {
      for (const type of ["pointerover", "pointerdown", "focusin"]) $(sel)!.dispatchEvent(new Event(type, { bubbles: true }));
      $(sel)!.click();
    }
    expect(load).not.toHaveBeenCalled();
    expect(asked).toEqual([]);
  });
  test.each(["pointerover", "pointerdown", "focusin"])("%s on a picture fetches it, once", (type) => {
    const load = vi.fn(async () => fake());
    enhanceImageLightbox(root(), { load });
    $("#a")!.dispatchEvent(new Event(type, { bubbles: true }));
    $("#b img")!.dispatchEvent(new Event(type, { bubbles: true }));
    expect(load).toHaveBeenCalledTimes(1);
  });
  test("a click before it has arrived is kept and carried out once", async () => {
    const v = fake();
    let arrive!: () => void;
    enhanceImageLightbox(root(), { load: () => new Promise((ok) => { arrive = () => ok(v); }) });
    $("#a")!.click();
    $("#a")!.click();
    expect(v.open).not.toHaveBeenCalled();
    arrive();
    await tick();
    expect(v.open).toHaveBeenCalledTimes(1);
    expect(v.open.mock.calls[0]![0]).toBe($("#a"));
  });
  test("if it cannot be fetched, the click goes to the link's large file", async () => {
    $("#b")!.setAttribute("href", "#large");
    enhanceImageLightbox(root(), { load: async () => { throw new Error("offline"); } });
    $("#b img")!.click();
    await tick();
    expect(location.hash).toBe("#large");
  });
  test("a click with Ctrl, Meta, Shift or another button is left to the browser; Enter and Space open a plain picture", async () => {
    const v = fake();
    enhanceImageLightbox(root(), { load: async () => v });
    for (const more of [{ ctrlKey: true }, { metaKey: true }, { shiftKey: true }, { button: 1 }]) {
      const e = new MouseEvent("click", { bubbles: true, cancelable: true, ...more });
      $("#a")!.dispatchEvent(e);
      expect(e.defaultPrevented).toBe(false);
    }
    for (const k of ["Enter", " "]) {
      $("#a")!.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true }));
      await tick();
    }
    expect(v.open).toHaveBeenCalledTimes(2);
    // A link turns Enter into a click by itself.
    const e = new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true });
    $("#b")!.dispatchEvent(e);
    expect(e.defaultPrevented).toBe(false);
  });
});

test("twice does nothing twice; a link inside an enhanced article is left to the article; off takes everything off", async () => {
  const v = fake();
  const off = enhanceImageLightbox(root(), { load: async () => v });
  expect(enhanceImageLightbox(root())).toBe(off);
  const link = $("#b")!;
  link.dataset.enhance = "image-lightbox";
  enhanceImageLightbox(link, { load: async () => v });
  $("#b img")!.click();
  await tick();
  expect(v.open).toHaveBeenCalledTimes(1);
  expect(v.open.mock.calls[0]![1]).toBe(root());
  off();
  expect(v.close).toHaveBeenCalled();
  expect($$("[role]")).toEqual([]);
  $("#a")!.click();
  await tick();
  expect(v.open).toHaveBeenCalledTimes(1);
  expect(dialog()).toBeNull();
});
