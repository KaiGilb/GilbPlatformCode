// Extra tests for the "mouse" and "scrolling" recipes: every preview renders (still and live), and every behavior.js cleans up after itself.
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { render } from "@testing-library/react";
import { loadPreviews, stylesIn } from "./index";
import * as b0 from "./recipes/magnetic-button/behavior.js";
import * as b1 from "./recipes/3d-tilt/behavior.js";
import * as b2 from "./recipes/cursor-trail/behavior.js";
import * as b3 from "./recipes/custom-cursor/behavior.js";
import * as b4 from "./recipes/image-magnifier/behavior.js";
import * as b5 from "./recipes/ripple/behavior.js";
import * as b6 from "./recipes/particle-trail/behavior.js";
import * as b7 from "./recipes/cursor-following-gradient/behavior.js";
import * as b8 from "./recipes/scrollytelling/behavior.js";
import * as b9 from "./recipes/infinite-scroll/behavior.js";
import * as b10 from "./recipes/hide-on-scroll-header/behavior.js";
import * as b11 from "./recipes/back-to-top/behavior.js";
import * as b12 from "./recipes/pull-to-refresh/behavior.js";

type Behavior = { attach: (root: HTMLElement, options?: Record<string, unknown>) => () => void };
const behaviors: Record<string, Behavior> = {
  "./recipes/magnetic-button/behavior.js": b0,
  "./recipes/3d-tilt/behavior.js": b1,
  "./recipes/cursor-trail/behavior.js": b2,
  "./recipes/custom-cursor/behavior.js": b3,
  "./recipes/image-magnifier/behavior.js": b4,
  "./recipes/ripple/behavior.js": b5,
  "./recipes/particle-trail/behavior.js": b6,
  "./recipes/cursor-following-gradient/behavior.js": b7,
  "./recipes/scrollytelling/behavior.js": b8,
  "./recipes/infinite-scroll/behavior.js": b9,
  "./recipes/hide-on-scroll-header/behavior.js": b10,
  "./recipes/back-to-top/behavior.js": b11,
  "./recipes/pull-to-refresh/behavior.js": b12,
};

const CATS = ["mouse", "scrolling"] as const;
const mine = (cat: (typeof CATS)[number]) => stylesIn(cat).map((s) => s.id);
const behaviorOf = (id: string) => behaviors[`./recipes/${id}/behavior.js`];

let reduce = false;
beforeEach(() => {
  reduce = false;
  vi.stubGlobal("matchMedia", (q: string) => ({ matches: reduce && q.includes("reduce"), media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, onchange: null, dispatchEvent: () => false }));
});
afterEach(() => vi.unstubAllGlobals());

describe.each(CATS)("%s previews", (cat) => {
  test("every entry has a preview", async () => {
    expect(Object.keys(await loadPreviews(cat)).sort()).toEqual([...mine(cat)].sort());
  });
  test.each([false, true])("every id renders and unmounts without throwing (reducedMotion %s)", async (reducedMotion) => {
    const map = await loadPreviews(cat);
    for (const id of mine(cat)) {
      const { container, unmount } = render(map[id]!({ values: {}, reducedMotion }));
      const root = container.firstElementChild as HTMLElement;
      expect(root.getAttribute("data-style-id"), id).toBe(id);
      expect(root.className.includes("se-preview--still"), id).toBe(reducedMotion);
      expect(container.innerHTML, id).toContain(`se-${id}`);
      expect(container.innerHTML, id).not.toMatch(/<img|url\(/);
      unmount();
    }
  });
});

// Records every listener added and not removed, on any EventTarget.
function trackListeners() {
  const open = new Map<string, number>();
  const add = vi.spyOn(EventTarget.prototype, "addEventListener").mockImplementation(function (this: EventTarget, t: string, l: unknown) {
    if (l) open.set(`${t}`, (open.get(`${t}`) ?? 0) + 1);
    return undefined as never;
  });
  const del = vi.spyOn(EventTarget.prototype, "removeEventListener").mockImplementation(function (this: EventTarget, t: string, l: unknown) {
    if (l) open.set(`${t}`, (open.get(`${t}`) ?? 0) - 1);
    return undefined as never;
  });
  return { open, restore: () => (add.mockRestore(), del.mockRestore()), added: () => add.mock.calls.length };
}

class FakeIO {
  static all: FakeIO[] = [];
  disconnected = false;
  constructor(public cb: (e: { isIntersecting: boolean; target: Element }[]) => void) {
    FakeIO.all.push(this);
  }
  observe() {}
  unobserve() {}
  disconnect() {
    this.disconnected = true;
  }
}

function area(id: string): HTMLElement {
  const root = document.createElement("div");
  root.innerHTML =
    id === "infinite-scroll"
      ? '<span class="se-infinite-scroll__sentinel"></span>'
      : id === "scrollytelling"
        ? '<div class="se-scrollytelling__step"></div><div class="se-scrollytelling__step"></div>'
        : id === "hide-on-scroll-header"
          ? '<header class="se-hide-on-scroll-header"></header>'
          : id === "back-to-top"
            ? '<button class="se-back-to-top"></button>'
            : `<button class="se-${id}">x</button>`;
  document.body.append(root);
  return root;
}

const withBehavior = [...CATS.flatMap(mine)].filter((id) => behaviorOf(id));
const STILL_WHEN_REDUCED = ["magnetic-button", "3d-tilt", "cursor-trail", "ripple", "particle-trail", "cursor-following-gradient"];

describe.each(withBehavior)("behavior %s", (id) => {
  const opts: Record<string, unknown> = { loadMore: () => undefined };
  beforeEach(() => vi.stubGlobal("IntersectionObserver", FakeIO));
  afterEach(() => {
    document.body.innerHTML = "";
    FakeIO.all = [];
  });

  test("attach then detach leaves no listener and no observer behind", () => {
    const root = area(id);
    const t = trackListeners();
    const detach = behaviorOf(id)!.attach(root, opts);
    expect(typeof detach).toBe("function");
    detach();
    const left = [...t.open.values()].filter((n) => n !== 0);
    t.restore();
    expect(left).toEqual([]);
    expect(FakeIO.all.every((o) => o.disconnected)).toBe(true);
    expect(root.querySelector("[class*='__layer'], [class*='__lens'], [class*='__ring'], [class*='__wave'], [class*='__dot']")).toBeNull();
  });

  test.runIf(STILL_WHEN_REDUCED.includes(id))("with reduced motion it adds nothing and does nothing", () => {
    reduce = true;
    const root = area(id);
    const before = root.innerHTML;
    const t = trackListeners();
    const detach = behaviorOf(id)!.attach(root, opts);
    expect(t.added()).toBe(0);
    detach();
    t.restore();
    expect(root.innerHTML).toBe(before);
  });

  test.runIf(!STILL_WHEN_REDUCED.includes(id))("with reduced motion it still detaches cleanly and starts no animation", () => {
    reduce = true;
    const root = area(id);
    const raf = vi.spyOn(window, "requestAnimationFrame");
    const detach = behaviorOf(id)!.attach(root, opts);
    expect(raf).not.toHaveBeenCalled();
    detach();
    raf.mockRestore();
  });
});

describe("what the behaviors do", () => {
  beforeEach(() => vi.stubGlobal("IntersectionObserver", FakeIO));
  afterEach(() => {
    document.body.innerHTML = "";
    FakeIO.all = [];
  });
  const fire = (el: Element, type: string, init: MouseEventInit = {}) => el.dispatchEvent(new MouseEvent(type, { bubbles: true, ...init }));

  test("ripple adds a wave at a press and detach removes it", () => {
    const root = area("ripple");
    const detach = behaviorOf("ripple")!.attach(root);
    fire(root.firstElementChild!, "pointerdown", { clientX: 5, clientY: 5 });
    expect(root.querySelectorAll(".se-ripple__wave")).toHaveLength(1);
    detach();
    expect(root.querySelectorAll(".se-ripple__wave")).toHaveLength(0);
  });

  test("magnetic-button writes an offset when the pointer is near and resets on detach", () => {
    const root = area("magnetic-button");
    const btn = root.firstElementChild as HTMLElement;
    btn.getBoundingClientRect = () => ({ left: 100, top: 100, width: 80, height: 40, right: 180, bottom: 140, x: 100, y: 100, toJSON() {} });
    const detach = behaviorOf("magnetic-button")!.attach(root);
    fire(root, "pointermove", { clientX: 200, clientY: 120 });
    expect(btn.style.getPropertyValue("--se-magnetic-button-dx")).toBe("18px");
    detach();
    expect(btn.style.getPropertyValue("--se-magnetic-button-dx")).toBe("0px");
  });

  test("scrollytelling marks the step that is in view", () => {
    const root = area("scrollytelling");
    const detach = behaviorOf("scrollytelling")!.attach(root);
    const steps = root.querySelectorAll(".se-scrollytelling__step");
    FakeIO.all[0]!.cb([{ isIntersecting: true, target: steps[1]! }]);
    expect(root.style.getPropertyValue("--se-scrollytelling-step")).toBe("1");
    expect(steps[1]!.className).toContain("--active");
    detach();
    expect(root.style.getPropertyValue("--se-scrollytelling-step")).toBe("");
  });

  test("infinite-scroll calls loadMore once at a time", async () => {
    const root = area("infinite-scroll");
    let release: () => void = () => {};
    const loadMore = vi.fn(() => new Promise<void>((r) => (release = r)));
    const detach = behaviorOf("infinite-scroll")!.attach(root, { loadMore });
    const hit = [{ isIntersecting: true, target: root }];
    FakeIO.all[0]!.cb(hit);
    FakeIO.all[0]!.cb(hit);
    expect(loadMore).toHaveBeenCalledTimes(1);
    expect(root.getAttribute("aria-busy")).toBe("true");
    release();
    await Promise.resolve();
    await Promise.resolve();
    expect(root.hasAttribute("aria-busy")).toBe(false);
    detach();
  });

  test("back-to-top shows after the threshold and goes to the top on click", () => {
    const root = area("back-to-top");
    const box = document.createElement("div");
    const scrollTo = vi.fn();
    box.scrollTo = scrollTo;
    const detach = behaviorOf("back-to-top")!.attach(root, { scroller: box, after: 50 });
    const btn = root.querySelector(".se-back-to-top") as HTMLElement;
    expect(btn.className).not.toContain("--visible");
    box.scrollTop = 120;
    box.dispatchEvent(new Event("scroll"));
    expect(btn.className).toContain("--visible");
    btn.click();
    expect(scrollTo).toHaveBeenCalledWith({ top: 0, behavior: "smooth" });
    detach();
  });

  test("hide-on-scroll-header hides on the way down and shows on the way up", async () => {
    const root = area("hide-on-scroll-header");
    vi.stubGlobal("requestAnimationFrame", (f: FrameRequestCallback) => (queueMicrotask(() => f(0)), 1));
    const detach = behaviorOf("hide-on-scroll-header")!.attach(root, { after: 20 });
    const header = root.querySelector(".se-hide-on-scroll-header")!;
    root.scrollTop = 100;
    root.dispatchEvent(new Event("scroll"));
    await Promise.resolve();
    expect(header.className).toContain("--hidden");
    root.scrollTop = 60;
    root.dispatchEvent(new Event("scroll"));
    await Promise.resolve();
    expect(header.className).not.toContain("--hidden");
    detach();
  });

  test("pull-to-refresh calls onRefresh after a long pull from the top", async () => {
    const root = area("pull-to-refresh");
    const onRefresh = vi.fn();
    const detach = behaviorOf("pull-to-refresh")!.attach(root, { onRefresh, limit: 64 });
    fire(root, "mousedown", { clientY: 10 });
    fire(root, "mousemove", { clientY: 250 });
    fire(root, "mouseup", { clientY: 250 });
    expect(onRefresh).toHaveBeenCalledTimes(1);
    await Promise.resolve();
    detach();
  });
});
