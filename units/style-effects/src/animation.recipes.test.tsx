import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { CATEGORIES, loadPreviews, stylesIn } from "./index";
import { attach as flip } from "./recipes/flip/behavior.js";
import { attach as confetti } from "./recipes/confetti/behavior.js";
import { attach as hitstop } from "./recipes/hitstop/behavior.js";
import { attach as impact } from "./recipes/impact-frame/behavior.js";
import { attach as shared } from "./recipes/shared-element-transition/behavior.js";

const ids = stylesIn("animation").map((s) => s.id);

function stubMotion(reduce: boolean) {
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: reduce && query.includes("prefers-reduced-motion"),
    media: query,
    addEventListener() {},
    removeEventListener() {},
    addListener() {},
    removeListener() {},
    dispatchEvent: () => false,
    onchange: null,
  }));
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("animation previews", () => {
  test("there are 22 entries and every one has a preview", async () => {
    expect(ids).toHaveLength(22);
    expect(Object.keys(await loadPreviews("animation")).sort()).toEqual([...ids].sort());
  });

  describe.each([false, true])("reducedMotion %s", (reducedMotion) => {
    beforeEach(() => stubMotion(reducedMotion));
    test.each(ids)("%s renders without throwing, with its data-style-id and recipe class", async (id) => {
      const map = await loadPreviews("animation");
      const { container, unmount } = render(map[id]!({ values: {}, reducedMotion }));
      const root = container.firstElementChild as HTMLElement;
      expect(root.getAttribute("data-style-id")).toBe(id);
      expect(root.className.includes("se-preview--still")).toBe(reducedMotion);
      expect(container.innerHTML).toContain(`se-${id}`);
      expect(container.innerHTML).not.toMatch(/<img|url\(/);
      unmount();
    });
  });

  test("choices flow in as the recipe's custom properties", async () => {
    stubMotion(false);
    const map = await loadPreviews("animation");
    const { container } = render(map["slide-in"]!({ values: { from: "left", distance: "40" }, reducedMotion: false }));
    const root = container.firstElementChild as HTMLElement;
    expect(root.style.getPropertyValue("--se-slide-in-from")).toBe("left");
    expect(root.style.getPropertyValue("--se-slide-in-distance")).toBe("40px");
  });

  test("the timed scenes replay while motion is on and stand still when it is reduced", async () => {
    vi.useFakeTimers();
    stubMotion(false);
    const map = await loadPreviews("animation");
    const { container, unmount } = render(map["fade-in"]!({ values: {}, reducedMotion: false }));
    const first = container.querySelector(".se-fade-in");
    await act(async () => {
      vi.advanceTimersByTime(2700);
    });
    expect(container.querySelector(".se-fade-in")).not.toBe(first);
    unmount();
    const still = render(map["fade-in"]!({ values: {}, reducedMotion: true }));
    const kept = still.container.querySelector(".se-fade-in");
    await act(async () => {
      vi.advanceTimersByTime(10000);
    });
    expect(still.container.querySelector(".se-fade-in")).toBe(kept);
  });
});

describe("no preview touches the document's own view transition by itself", () => {
  beforeEach(() => stubMotion(false));
  const start = () => {
    const fn = vi.fn((cb: () => void) => {
      cb();
      return { ready: Promise.resolve(), finished: Promise.resolve() };
    });
    (document as unknown as { startViewTransition: unknown }).startViewTransition = fn;
    return fn;
  };
  afterEach(() => {
    delete (document as unknown as { startViewTransition?: unknown }).startViewTransition;
  });

  test.each(CATEGORIES.map((c) => c.id))("%s: across a 60 s auto loop and after clicks no preview calls document.startViewTransition", async (cat) => {
    vi.useFakeTimers();
    const fn = start();
    vi.stubGlobal("scrollTo", () => {});
    Element.prototype.scrollTo = () => {};
    const map = await loadPreviews(cat);
    for (const id of Object.keys(map)) {
      const { container, unmount } = render(map[id]!({ values: {}, reducedMotion: false }));
      // 60 s in all: 30 s of auto loop, every button clicked once, then 30 s more (one large step each).
      await act(async () => {
        vi.advanceTimersByTime(30000);
      });
      const buttons = Array.from(container.querySelectorAll("button, summary, [role=button]"));
      await act(async () => {
        for (const b of buttons) fireEvent.click(b);
      });
      await act(async () => {
        vi.advanceTimersByTime(30000);
      });
      const calls = fn.mock.calls.length;
      const bodyClass = document.body.className;
      const htmlClass = document.documentElement.className;
      unmount();
      expect(calls, id).toBe(0);
      expect(bodyClass, id).toBe("");
      expect(htmlClass, id).toBe("");
    }
  }, 30000);

  test("page-transition: a click on Next page runs the in-frame motion, not a view transition", async () => {
    vi.useFakeTimers();
    const fn = start();
    const map = await loadPreviews("animation");
    const { container } = render(map["page-transition"]!({ values: {}, reducedMotion: false }));
    const pages = container.querySelector<HTMLElement>(".se-pv-animation-pages")!;
    fireEvent.click(container.querySelector("button")!);
    expect(container.querySelector<HTMLElement>(".se-pv-animation-page--a")!.style.animation).toContain("se-page-transition-out");
    await act(async () => {
      vi.advanceTimersByTime(200);
    });
    expect(pages.dataset.page).toBe("b");
    expect(fn).not.toHaveBeenCalled();
  });

  test("shared-element-transition: a click on a tile opens the detail inside the frame", async () => {
    vi.useFakeTimers();
    const fn = start();
    const map = await loadPreviews("animation");
    const { container } = render(map["shared-element-transition"]!({ values: {}, reducedMotion: false }));
    fireEvent.click(container.querySelector(".se-shared-element-transition__item")!);
    expect(container.querySelector(".se-shared-element-transition")!.hasAttribute("data-se-open")).toBe(true);
    expect(fn).not.toHaveBeenCalled();
  });
});

type Attach = (root: Element, options?: object) => () => void;
const BEHAVIORS: [string, Attach][] = [
  ["flip", flip],
  ["confetti", confetti],
  ["hitstop", hitstop],
  ["impact-frame", impact],
  ["shared-element-transition", shared],
];

describe.each(BEHAVIORS)("behavior.js of %s", (_id, attach) => {
  test("attach then detach leaves no listener behind", () => {
    stubMotion(false);
    const root = document.createElement("div");
    document.body.appendChild(root);
    const add = vi.spyOn(root, "addEventListener");
    const remove = vi.spyOn(root, "removeEventListener");
    const winAdd = vi.spyOn(window, "addEventListener");
    const winRemove = vi.spyOn(window, "removeEventListener");
    const detach = attach(root);
    expect(add.mock.calls.length + winAdd.mock.calls.length).toBeGreaterThan(0);
    detach();
    for (const [type, fn] of add.mock.calls) expect(remove.mock.calls.some(([t, f]) => t === type && f === fn), `${type} on root`).toBe(true);
    for (const [type, fn] of winAdd.mock.calls) expect(winRemove.mock.calls.some(([t, f]) => t === type && f === fn), `${type} on window`).toBe(true);
    root.remove();
  });

  test("with reduced motion it adds no animation hook", () => {
    stubMotion(true);
    const root = document.createElement("div");
    root.innerHTML = '<button data-se-confetti data-se-impact class="se-shared-element-transition__item">x</button><div class="se-shared-element-transition__detail"></div>';
    document.body.appendChild(root);
    const winAdd = vi.spyOn(window, "addEventListener");
    const detach = attach(root);
    root.querySelector("button")!.click();
    root.dispatchEvent(new Event("se-confetti"));
    root.dispatchEvent(new Event("se-impact"));
    expect(root.querySelector(".se-confetti__burst")).toBeNull();
    expect(root.className).toBe("");
    expect(root.querySelector("button")!.className).not.toContain("se-hitstop--hit");
    expect(winAdd).not.toHaveBeenCalled();
    detach();
    root.remove();
  });
});

describe("behavior effects", () => {
  beforeEach(() => stubMotion(false));

  test("confetti makes a burst on a click, caps the bursts and removes them on detach", () => {
    const root = document.createElement("div");
    root.innerHTML = '<button data-se-confetti>Done</button>';
    document.body.appendChild(root);
    const detach = confetti(root, { count: 10 });
    for (let i = 0; i < 6; i++) root.querySelector("button")!.click();
    expect(root.querySelectorAll(".se-confetti__burst").length).toBe(4);
    expect(root.querySelectorAll(".se-confetti__burst")[0]!.children.length).toBe(10);
    detach();
    expect(root.querySelector(".se-confetti__burst")).toBeNull();
    root.remove();
  });

  test("hitstop freezes on a click and thaws after its time", () => {
    vi.useFakeTimers();
    const root = document.createElement("div");
    root.innerHTML = "<button>Hit</button>";
    document.body.appendChild(root);
    const detach = hitstop(root, { ms: 100 });
    root.querySelector("button")!.click();
    expect(root.classList.contains("se-hitstop--frozen")).toBe(true);
    vi.advanceTimersByTime(120);
    expect(root.classList.contains("se-hitstop--frozen")).toBe(false);
    detach();
    root.remove();
  });

  test("impact frame flashes at most once a second", () => {
    vi.useFakeTimers();
    const root = document.createElement("div");
    document.body.appendChild(root);
    const detach = impact(root);
    root.dispatchEvent(new Event("se-impact"));
    expect(root.classList.contains("se-impact-frame--flash")).toBe(true);
    vi.advanceTimersByTime(250);
    expect(root.classList.contains("se-impact-frame--flash")).toBe(false);
    root.dispatchEvent(new Event("se-impact"));
    expect(root.classList.contains("se-impact-frame--flash")).toBe(false);
    vi.advanceTimersByTime(1000);
    root.dispatchEvent(new Event("se-impact"));
    expect(root.classList.contains("se-impact-frame--flash")).toBe(true);
    detach();
    expect(root.classList.contains("se-impact-frame--flash")).toBe(false);
    root.remove();
  });

  test("shared element opens and closes the detail view even without view transitions", () => {
    const root = document.createElement("div");
    root.innerHTML =
      '<button class="se-shared-element-transition__item">a</button><div class="se-shared-element-transition__detail"><button class="se-shared-element-transition__back">b</button></div>';
    document.body.appendChild(root);
    const detach = shared(root);
    root.querySelector<HTMLElement>(".se-shared-element-transition__item")!.click();
    expect(root.hasAttribute("data-se-open")).toBe(true);
    root.querySelector<HTMLElement>(".se-shared-element-transition__back")!.click();
    expect(root.hasAttribute("data-se-open")).toBe(false);
    detach();
    root.remove();
  });
});
