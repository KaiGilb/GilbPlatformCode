import { afterEach, describe, expect, test, vi } from "vitest";
import { render } from "@testing-library/react";
import { loadPreviews } from "./index";
import { attach as themeReveal } from "./recipes/theme-reveal-transition/behavior.js";
import { attach as shakeError } from "./recipes/shake-error/behavior.js";
import { attach as odometer } from "./recipes/odometer/behavior.js";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  delete (document as unknown as { startViewTransition?: unknown }).startViewTransition;
  document.body.innerHTML = "";
  document.documentElement.className = "";
  document.documentElement.removeAttribute("style");
});

const stubReduced = (reduce: boolean) =>
  vi.stubGlobal("matchMedia", (q: string) => ({ matches: reduce && q.includes("reduce"), media: q, addEventListener() {}, removeEventListener() {} }));

function host(html: string): HTMLElement {
  const el = document.createElement("div");
  el.innerHTML = html;
  document.body.append(el);
  return el.firstElementChild as HTMLElement;
}

describe("the new Visual, Lighting, Animation and Typography previews take their choices", () => {
  test.each([
    ["visual", "corner-shapes", { shape: "bevel", size: "20" }, { "--se-corner-shapes-shape": "bevel", "--se-corner-shapes-size": "20px" }],
    ["visual", "pixel-ui", { "pixel-size": "5", accent: "#102030" }, { "--se-pixel-ui-pixel-size": "5px", "--se-pixel-ui-accent": "#102030" }],
    ["lighting", "border-beam", { speed: "9" }, { "--se-border-beam-speed": "9s" }],
    ["animation", "pulse-ping", { speed: "3" }, { "--se-pulse-ping-speed": "3s" }],
    ["typography", "drop-cap", { lines: "4" }, { "--se-drop-cap-lines": "4" }],
  ] as const)("%s / %s", async (cat, id, values, expected) => {
    const map = await loadPreviews(cat);
    const { container } = render(map[id]!({ values, reducedMotion: true }));
    const root = container.firstElementChild as HTMLElement;
    for (const [k, v] of Object.entries(expected)) expect(root.style.getPropertyValue(k)).toBe(v);
  });
});

describe("theme-reveal-transition behavior", () => {
  const html = '<div class="se-theme-reveal-transition"><button class="se-theme-reveal-transition__toggle">Switch</button></div>';

  test("without view transitions a click just applies the change", () => {
    stubReduced(false);
    const el = host(html);
    const apply = vi.fn();
    const detach = themeReveal(el, { apply });
    el.querySelector("button")!.click();
    expect(apply).toHaveBeenCalledTimes(1);
    detach();
    el.querySelector("button")!.click();
    expect(apply).toHaveBeenCalledTimes(1);
  });

  test("with view transitions the change runs inside one, the class is on <html> meanwhile and tidied after", async () => {
    stubReduced(false);
    const el = host(html);
    const apply = vi.fn();
    let finish!: () => void;
    const start = vi.fn((cb: () => void) => {
      cb();
      return { ready: Promise.resolve(), finished: new Promise<void>((r) => (finish = r)) };
    });
    (document as unknown as { startViewTransition: unknown }).startViewTransition = start;
    (document.documentElement as unknown as { animate: unknown }).animate = vi.fn();
    const detach = themeReveal(el, { apply });
    el.querySelector("button")!.click();
    expect(start).toHaveBeenCalledTimes(1);
    expect(apply).toHaveBeenCalledTimes(1);
    expect(document.documentElement.classList.contains("se-theme-reveal-transition--wipe")).toBe(true);
    finish();
    await Promise.resolve();
    await Promise.resolve();
    expect(document.documentElement.className).toBe("");
    detach();
  });

  test("under reduced motion the theme switches at once, with no view transition", () => {
    stubReduced(true);
    const el = host(html);
    const apply = vi.fn();
    const start = vi.fn();
    (document as unknown as { startViewTransition: unknown }).startViewTransition = start;
    const detach = themeReveal(el, { apply });
    el.querySelector("button")!.click();
    expect(apply).toHaveBeenCalledTimes(1);
    expect(start).not.toHaveBeenCalled();
    detach();
  });

  test("by default it flips data-theme on <html>", () => {
    stubReduced(false);
    const el = host(html);
    const detach = themeReveal(el);
    el.querySelector("button")!.click();
    expect(document.documentElement.getAttribute("data-theme")).toBe("dark");
    el.querySelector("button")!.click();
    expect(document.documentElement.getAttribute("data-theme")).toBe("light");
    detach();
  });
});

describe("shake-error behavior", () => {
  test("an invalid event and aria-invalid both shake the field; animationend clears it; detach leaves no listeners", async () => {
    stubReduced(false);
    const el = host('<form class="se-shake-error"><input name="a" /></form>');
    const add = vi.spyOn(el, "addEventListener");
    const remove = vi.spyOn(el, "removeEventListener");
    const detach = shakeError(el);
    const input = el.querySelector("input")!;
    input.dispatchEvent(new Event("invalid"));
    expect(input.classList.contains("se-shake-error--shake")).toBe(true);
    input.dispatchEvent(new Event("animationend", { bubbles: true }));
    expect(input.classList.contains("se-shake-error--shake")).toBe(false);
    input.setAttribute("aria-invalid", "true");
    await Promise.resolve();
    expect(input.classList.contains("se-shake-error--shake")).toBe(true);
    detach();
    expect(input.classList.contains("se-shake-error--shake")).toBe(false);
    expect(remove.mock.calls.map((c) => c[0]).sort()).toEqual(add.mock.calls.map((c) => c[0]).sort());
    input.setAttribute("aria-invalid", "false");
    input.setAttribute("aria-invalid", "true");
    await Promise.resolve();
    expect(input.classList.contains("se-shake-error--shake")).toBe(false);
  });

  test("under reduced motion it does nothing", () => {
    stubReduced(true);
    const el = host('<form class="se-shake-error"><input /></form>');
    const add = vi.spyOn(el, "addEventListener");
    const detach = shakeError(el);
    el.querySelector("input")!.dispatchEvent(new Event("invalid"));
    expect(el.querySelector(".se-shake-error--shake")).toBeNull();
    expect(add).not.toHaveBeenCalled();
    detach();
  });
});

describe("odometer behavior", () => {
  const html = '<p><span class="se-odometer" data-odometer="1,240">1,240</span></p>';

  test("each digit becomes a strip, the sign keeps its text, and an update only moves the strips", async () => {
    stubReduced(false);
    const el = host(html);
    const num = el.querySelector<HTMLElement>(".se-odometer")!;
    const detach = odometer(el);
    expect(num.querySelectorAll(".se-odometer__strip")).toHaveLength(4);
    expect(num.querySelector(".se-odometer__sr")?.textContent).toBe("1,240");
    expect(num.textContent).toContain(",");
    const strip = num.querySelector<HTMLElement>(".se-odometer__strip")!;
    expect(strip.style.getPropertyValue("--se-odometer-d")).toBe("1");
    num.setAttribute("data-odometer", "1,372");
    await Promise.resolve();
    expect(num.querySelector(".se-odometer__strip")).toBe(strip);
    expect([...num.querySelectorAll<HTMLElement>(".se-odometer__strip")].map((s) => s.style.getPropertyValue("--se-odometer-d")).join("")).toBe("1372");
    expect(num.querySelector(".se-odometer__sr")?.textContent).toBe("1,372");
    detach();
    expect(num.textContent).toBe("1,240");
  });

  test("a number with a different shape is rebuilt", async () => {
    stubReduced(false);
    const el = host(html);
    const num = el.querySelector<HTMLElement>(".se-odometer")!;
    const detach = odometer(el);
    num.setAttribute("data-odometer", "$9.50");
    await Promise.resolve();
    expect(num.querySelectorAll(".se-odometer__strip")).toHaveLength(3);
    expect(num.querySelector(".se-odometer__sr")?.textContent).toBe("$9.50");
    detach();
  });

  test("under reduced motion the text is replaced with no strips", async () => {
    stubReduced(true);
    const el = host(html);
    const num = el.querySelector<HTMLElement>(".se-odometer")!;
    const detach = odometer(el);
    expect(num.querySelector(".se-odometer__strip")).toBeNull();
    num.setAttribute("data-odometer", "1,999");
    await Promise.resolve();
    expect(num.textContent).toBe("1,999");
    expect(num.querySelector(".se-odometer__strip")).toBeNull();
    detach();
    expect(num.textContent).toBe("1,240");
  });
});
