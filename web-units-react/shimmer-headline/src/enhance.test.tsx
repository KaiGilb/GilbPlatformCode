// The script a built page runs: the Vue unit's behaviour tests.
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { enhanceShimmerHeadline, enhanceShimmerHeadlines } from "./enhance";

const RUN = "gw-shimmer-run";
type Fake = { fire: (on: boolean) => void; disconnected: number; options?: IntersectionObserverInit };
let observers: Fake[] = [];
let reduced = false;

beforeEach(() => {
  observers = [];
  reduced = false;
  vi.useFakeTimers();
  vi.stubGlobal("matchMedia", (q: string) => ({ matches: reduced && q === "(prefers-reduced-motion: reduce)" }));
  vi.stubGlobal("IntersectionObserver", class {
    disconnected = 0;
    options?: IntersectionObserverInit;
    constructor(private cb: (e: { isIntersecting: boolean }[]) => void, options?: IntersectionObserverInit) {
      this.options = options;
      observers.push(this as unknown as Fake);
    }
    observe() {}
    disconnect() { this.disconnected++; }
    fire(on: boolean) { if (!this.disconnected) this.cb([{ isIntersecting: on }]); }
  });
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); document.body.innerHTML = ""; });

function headline() {
  document.body.innerHTML = '<h2 class="gw-shimmer" data-enhance="shimmer-headline">Keep it.</h2>';
  return document.querySelector("h2")!;
}
function ended(el: Element, name: string, from: Element = el) {
  const e = new Event("animationend", { bubbles: true });
  Object.defineProperty(e, "animationName", { value: name });
  from.dispatchEvent(e);
}
const see = () => { observers[0]!.fire(true); vi.advanceTimersByTime(220); };

describe("enhanceShimmerHeadline", () => {
  test("plain until seen; the sweep starts 220 ms after it comes into view", () => {
    const el = headline();
    enhanceShimmerHeadline(el);
    expect(observers[0]!.options).toEqual({ rootMargin: "0px 0px -8% 0px", threshold: 0.05 });
    observers[0]!.fire(false);
    vi.advanceTimersByTime(1000);
    expect(el.classList.contains(RUN)).toBe(false);
    observers[0]!.fire(true);
    vi.advanceTimersByTime(219);
    expect(el.classList.contains(RUN)).toBe(false);
    vi.advanceTimersByTime(1);
    expect(el.classList.contains(RUN)).toBe(true);
    expect(el.textContent).toBe("Keep it.");
  });
  test("the end of its own animation makes it plain again; others do not", () => {
    const el = headline();
    el.innerHTML = "<span>Keep it.</span>";
    enhanceShimmerHeadline(el);
    see();
    ended(el, "other");
    ended(el, "gw-shimmer-sweep", el.firstElementChild!);
    expect(el.classList.contains(RUN)).toBe(true);
    ended(el, "gw-shimmer-sweep");
    expect(el.classList.contains(RUN)).toBe(false);
  });
  test("if the end is never reported it is plain after 3.8s", () => {
    const el = headline();
    enhanceShimmerHeadline(el);
    see();
    vi.advanceTimersByTime(3799);
    expect(el.classList.contains(RUN)).toBe(true);
    vi.advanceTimersByTime(1);
    expect(el.classList.contains(RUN)).toBe(false);
  });
  test("once only, and a second call adds nothing", () => {
    const el = headline();
    const off = enhanceShimmerHeadline(el);
    expect(enhanceShimmerHeadline(el)).toBe(off);
    enhanceShimmerHeadlines(document);
    expect(observers).toHaveLength(1);
    see();
    vi.advanceTimersByTime(3800);
    observers[0]!.fire(true);
    vi.advanceTimersByTime(500);
    expect(el.classList.contains(RUN)).toBe(false);
  });
  test("every headline under a root is armed", () => {
    document.body.innerHTML = '<h2 data-enhance="shimmer-headline">a</h2><h2 data-enhance="shimmer-headline">b</h2><h2>c</h2>';
    const off = enhanceShimmerHeadlines();
    expect(observers).toHaveLength(2);
    off();
    expect(observers.map((o) => o.disconnected)).toEqual([1, 1]);
  });
  test.each([[0], [1000]])("taken off after %i ms: nothing sweeps and nothing is left", (ms) => {
    const el = headline();
    const off = enhanceShimmerHeadline(el);
    const removed = vi.spyOn(el, "removeEventListener");
    observers[0]!.fire(true);
    vi.advanceTimersByTime(ms);
    off();
    vi.advanceTimersByTime(5000);
    expect(el.classList.contains(RUN)).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
    expect(removed).toHaveBeenCalledWith("animationend", expect.any(Function));
    enhanceShimmerHeadline(el);
    expect(observers).toHaveLength(2);
  });
  test("reduced motion or no IntersectionObserver: nothing is armed", () => {
    reduced = true;
    enhanceShimmerHeadline(headline());
    expect(observers).toHaveLength(0);
    reduced = false;
    delete (window as { IntersectionObserver?: unknown }).IntersectionObserver;
    vi.stubGlobal("IntersectionObserver", undefined);
    delete (window as { IntersectionObserver?: unknown }).IntersectionObserver;
    const el = headline();
    expect(() => enhanceShimmerHeadline(el)).not.toThrow();
    expect(el.classList.contains(RUN)).toBe(false);
  });
});
