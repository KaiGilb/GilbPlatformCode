import { afterEach, describe, expect, test, vi } from "vitest";
import { cleanup, fireEvent, render } from "@testing-library/react";
import { renderToStaticMarkup } from "react-dom/server";
import { SceneSlides, enhanceSceneSlides } from "./index";

const SCENES = [
  { title: ["Fired slowly", "made to last"] as [string, string], text: "Stoneware.", image: "/a.svg", linkLabel: "See", linkTo: "/see/" },
  { title: "Glazed by hand", text: "Ash glaze.", tone: "light" as const },
  { title: "Open Saturdays", text: "Come in." },
];
const all = (s: string) => [...document.querySelectorAll<HTMLElement>(s)];
const rect = (left: number) => ({ left }) as DOMRect;
/** jsdom lays nothing out: give the row places, and let scrollTo move them. */
function lay(at = 0) {
  let x = at;
  const track = document.querySelector<HTMLElement>(".gw-slides-track")!;
  track.getBoundingClientRect = () => rect(0);
  all(".gw-slides-scene").forEach((s, i) => (s.getBoundingClientRect = () => rect(i * 1000 - x)));
  const scrollTo = vi.fn((o: ScrollToOptions) => void (x = o.left!));
  Object.defineProperty(track, "scrollLeft", { get: () => x, configurable: true });
  track.scrollTo = scrollTo as typeof track.scrollTo;
  return { scrollTo, at: () => x };
}
const arrow = (step: number) => document.querySelector<HTMLButtonElement>(`.gw-slides-arrow[data-step="${step}"]`)!;
const current = () => all(".gw-slides-dot").findIndex((d) => d.getAttribute("aria-current") === "true");
afterEach(() => {
  cleanup();
  document.body.innerHTML = "";
});

describe("SceneSlides", () => {
  test("built HTML: dots are links to the scenes, arrows wait hidden for the script", () => {
    document.body.innerHTML = renderToStaticMarkup(<SceneSlides scenes={SCENES} />);
    for (const a of all(".gw-slides-dot")) expect(document.getElementById(a.getAttribute("href")!.slice(1))!.className).toContain("gw-slides-scene");
    expect(all(".gw-slides-arrow").map((a) => a.hidden)).toEqual([true, true]);
    expect(all(".gw-slides-dot")[0]!.getAttribute("aria-label")).toBe("1. Fired slowly made to last");
    expect(all("h2")[0]!.textContent).toBe("Fired slowly made to last");
  });
  test("with the script: arrows move the row, mark the dot and stop at the ends", () => {
    render(<SceneSlides scenes={SCENES} />);
    const row = lay();
    expect(all(".gw-slides-arrow").map((a) => a.hidden)).toEqual([false, false]);
    fireEvent.click(arrow(1));
    fireEvent.click(arrow(1));
    expect(row.at()).toBe(2000);
    expect(current()).toBe(2);
    expect(arrow(1).getAttribute("aria-disabled")).toBe("true");
    expect(arrow(-1).getAttribute("aria-disabled")).toBe("false");
    fireEvent.click(arrow(1));
    expect(row.at()).toBe(2000);
  });
  test("keys and dots move the row; a dot does not follow its link", () => {
    render(<SceneSlides scenes={SCENES} />);
    const row = lay();
    const track = document.querySelector(".gw-slides-track")!;
    fireEvent.keyDown(track, { key: "End" });
    expect(row.at()).toBe(2000);
    fireEvent.keyDown(track, { key: "ArrowLeft" });
    expect(row.at()).toBe(1000);
    fireEvent.keyDown(track, { key: "Home" });
    expect(row.at()).toBe(0);
    expect(fireEvent.click(all(".gw-slides-dot")[1]!)).toBe(false);
    expect(row.at()).toBe(1000);
    expect(fireEvent.keyDown(track, { key: "ArrowDown" })).toBe(true);
  });
  test("twice does nothing twice, and it can be taken off", () => {
    document.body.innerHTML = renderToStaticMarkup(<SceneSlides scenes={SCENES} />);
    const root = document.querySelector<HTMLElement>(".gw-slides")!;
    const row = lay();
    const off = enhanceSceneSlides(root);
    expect(enhanceSceneSlides(root)).toBe(off);
    fireEvent.click(arrow(1));
    expect(row.scrollTo).toHaveBeenCalledTimes(1);
    off();
    expect(all(".gw-slides-arrow").map((a) => a.hidden)).toEqual([true, true]);
    expect(current()).toBe(-1);
    fireEvent.click(arrow(1));
    expect(row.scrollTo).toHaveBeenCalledTimes(1);
  });
  test("priority loads only the first picture at once", () => {
    render(<SceneSlides priority scenes={[{ title: "A", image: "/a.svg" }, { title: "B", image: "/b.svg" }]} />);
    expect(all("img").map((i) => [i.getAttribute("loading"), i.getAttribute("fetchpriority"), i.getAttribute("alt")])).toEqual([["eager", "high", ""], ["lazy", null, ""]]);
  });
  test("one scene: no controls, no tab stop", () => {
    render(<SceneSlides scenes={[SCENES[0]!]} />);
    expect(document.querySelector(".gw-slides-controls")).toBeNull();
    expect(document.querySelector(".gw-slides-track")!.getAttribute("tabindex")).toBeNull();
  });
});
