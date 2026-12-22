// The viewer, opened through the real starter script. Gestures, motion and layout are proven in Chrome.
import axe from "axe-core";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { $, $$, asked, axeOptions, broken, button, dialog, key, slideImg, stubBrowser, tick, until } from "../test/helpers";
import { enhanceImageLightboxes } from "./enhance";
import * as viewer from "./viewer";

const picture = (id: string, more = "") => `<img id="${id}" src="/${id}.jpg" alt="Picture ${id}" ${more}>`;
let off = () => {};
beforeEach(() => {
  stubBrowser();
  document.body.innerHTML = `<main><article data-enhance="image-lightbox">
    <figure>${picture("one", 'data-full="/one-large.jpg"')}<figcaption>The first</figcaption></figure>
    ${picture("two", 'title="Second, by the site"')}
    ${picture("three")}
    ${picture("out", 'data-lightbox="off"')}
  </article></main>`;
});
afterEach(() => { off(); viewer.close(); document.body.innerHTML = ""; document.documentElement.removeAttribute("style"); });

const open = async (id: string, byKey = false) => {
  off = enhanceImageLightboxes();
  const el = $("#" + id)!;
  if (byKey) el.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
  else el.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, detail: 1 }));
  await until(dialog);
};
const cap = () => $(".gw-box-cap")!.textContent;
const count = () => $(".gw-box-count")!.textContent;
const zoomOf = () => Number(/scale\(([\d.]+)\)/.exec($('.gw-box-slide[aria-hidden="false"] .gw-box-frame')!.style.transform)?.[1] ?? 1);
const closed = () => until(() => !dialog());

describe("opening and closing", () => {
  test("a click opens a modal dialog named by the picture, with its set, a caption and the large file", async () => {
    await open("one");
    expect(dialog()!.open).toBe(true);
    expect(dialog()!.getAttribute("aria-label")).toBe("Picture one");
    expect([count(), cap()]).toEqual(["1 of 3", "The first"]);
    await until(() => slideImg().getAttribute("src") === "/one-large.jpg");
    expect(slideImg().alt).toBe("Picture one");
    expect(document.activeElement).toBe(dialog());
    expect(document.documentElement.style.overflow).toBe("hidden");
    expect($("#one")!.style.visibility).toBe("hidden");
  });
  test("opened by a key, the focus is on Close", async () => {
    await open("one", true);
    expect(document.activeElement).toBe(button("Close"));
  });
  test("large files are asked for only when open: the one shown and its neighbours", async () => {
    off = enhanceImageLightboxes();
    expect(asked).toEqual([]);
    $("#two")!.click();
    await until(() => asked.length === 3);
  });
  test.each([
    ["the Close button", () => button("Close")!.click()],
    ["Escape", () => key("Escape")],
    ["a close request (Escape, the back gesture)", () => dialog()!.dispatchEvent(new Event("cancel", { cancelable: true }))],
    ["the browser closing it anyway", () => dialog()!.close()],
  ])("%s closes it and puts the page back", async (_n, act) => {
    const entries = history.length;
    await open("one");
    act();
    await closed();
    expect(document.documentElement.style.overflow).toBe("");
    expect($("#one")!.style.visibility).toBe("");
    expect(document.activeElement).toBe($("#one"));
    expect(history.length).toBe(entries);
  });
  test("taking the script off while open closes it", async () => {
    await open("one");
    off();
    expect(dialog()).toBeNull();
    expect(document.documentElement.style.overflow).toBe("");
  });
});

describe("moving through the set", () => {
  test("arrows and buttons move and are held at the ends; Home and End jump; each change is announced once", async () => {
    await open("one");
    const live = $('.gw-box-sr[aria-live="polite"]')!;
    expect(live.textContent).toBe("");
    expect(button("Previous picture")!.disabled).toBe(true);
    key("ArrowLeft");
    expect(count()).toBe("1 of 3");
    key("ArrowRight");
    expect([count(), cap(), live.textContent]).toEqual(["2 of 3", "Second, by the site", "2 of 3, Picture two"]);
    expect(dialog()!.getAttribute("aria-label")).toBe("Picture two");
    button("Next picture")!.click();
    expect([count(), cap()]).toEqual(["3 of 3", ""]);
    expect(button("Next picture")!.disabled).toBe(true);
    key("Home");
    expect(count()).toBe("1 of 3");
    key("End");
    expect(count()).toBe("3 of 3");
  });
  test("closing gives the focus to the picture last shown", async () => {
    await open("one");
    key("ArrowRight");
    key("Escape");
    await closed();
    expect(document.activeElement).toBe($("#two"));
  });
  test("Tab stays inside: from the last button it wraps to the first, and Shift+Tab back", async () => {
    await open("two");
    const list = $$<HTMLButtonElement>("dialog button:not([disabled])");
    list.at(-1)!.focus();
    key("Tab");
    expect(document.activeElement).toBe(list[0]);
    key("Tab", { shiftKey: true });
    expect(document.activeElement).toBe(list.at(-1));
  });
});

test("+ - and 0 zoom and reset, held between fit and the most; the buttons follow", async () => {
  await open("one");
  await tick();
  expect([button("Zoom out")!.disabled, button("Fit to screen")!.disabled, button("Zoom in")!.disabled]).toEqual([true, true, false]);
  key("+");
  expect(zoomOf()).toBeCloseTo(1.5);
  for (let i = 0; i < 20; i++) key("=");
  expect(button("Zoom in")!.disabled).toBe(true);
  const most = zoomOf();
  key("+");
  expect(zoomOf()).toBe(most);
  key("-");
  expect(zoomOf()).toBeLessThan(most);
  key("0");
  expect(zoomOf()).toBe(1);
});

describe("captions and words", () => {
  test("the figcaption comes first, then the site's title; alt text only when asked for; none when turned off", async () => {
    $("#one")!.title = "Not this";
    await open("one");
    expect(cap()).toBe("The first");
    off();
    $("article")!.dataset.altCaption = "";
    await open("three");
    expect(cap()).toBe("Picture three");
    off();
    $("article")!.dataset.noCaption = "";
    await open("one");
    expect(cap()).toBe("");
  });
  test("another language reaches every word", async () => {
    $("article")!.dataset.words = JSON.stringify({ close: "Lukk", next: "Neste", previous: "Forrige", zoomIn: "Inn", zoomOut: "Ut", zoomReset: "Tilpass", count: "{n} av {total}" });
    await open("two");
    for (const name of ["Lukk", "Neste", "Forrige", "Inn", "Ut", "Tilpass"]) expect(button(name), name).not.toBeNull();
    expect(count()).toBe("2 av 3");
  });
});

test("a failing large file leaves the page's own file showing", async () => {
  broken.add("one-large.jpg");
  await open("one");
  await until(() => asked.includes("/one-large.jpg"));
  await tick();
  expect(slideImg().getAttribute("src")).toContain("/one.jpg");
});

test("axe: no violations on the marked article and the open dialog (contrast and layout are checked in Chrome)", async () => {
  off = enhanceImageLightboxes();
  expect((await axe.run(document.body, axeOptions)).violations).toEqual([]);
  $("#two")!.click();
  await until(dialog);
  await tick();
  expect((await axe.run(document.body, axeOptions)).violations).toEqual([]);
});
