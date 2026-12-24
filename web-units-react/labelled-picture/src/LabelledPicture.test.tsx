import { afterEach, describe, expect, test } from "vitest";
import { cleanup, fireEvent, render } from "@testing-library/react";
import { renderToStaticMarkup } from "react-dom/server";
import axe from "axe-core";
import { LabelledPicture, enhanceLabelledPicture } from "./index";

const POINTS = [
  { name: "Rim", text: "Smoothed by hand.", x: 40, y: 20 },
  { name: "Glaze", text: "Wood ash.", x: 70, y: 50 },
  { name: "Foot", text: "Left bare.", x: 120, y: -5 },
];
const all = (s: string) => [...document.querySelectorAll<HTMLElement>(s)];
const buttons = () => all("button.gw-points-point");
const shown = () => all(".gw-points-item").filter((i) => !i.hidden).map((i) => i.querySelector("p")!.textContent);
const part = () => <LabelledPicture points={POINTS} image="/a.svg" imageAlt="A jug" />;
afterEach(() => {
  cleanup();
  document.body.innerHTML = "";
  history.replaceState(null, "", "/");
});

describe("LabelledPicture", () => {
  test("built HTML: every point links to its text, all texts shown, buttons wait hidden", () => {
    document.body.innerHTML = renderToStaticMarkup(part());
    const links = all("a.gw-points-point");
    expect(links.map((a) => document.getElementById(a.getAttribute("href")!.slice(1))!.querySelector("p")!.textContent)).toEqual(["Smoothed by hand.", "Wood ash.", "Left bare."]);
    expect(links.every((a) => !a.hidden)).toBe(true);
    expect(buttons().every((b) => b.hidden)).toBe(true);
    expect(shown()).toHaveLength(3);
  });
  test("places are percent of the picture, kept inside it", () => {
    render(part());
    expect(all(".gw-points-spot").map((s) => [s.style.getPropertyValue("--gw-points-x"), s.style.getPropertyValue("--gw-points-y")])).toEqual([["40%", "20%"], ["70%", "50%"], ["100%", "0%"]]);
  });
  test("with the script: buttons replace links and choosing a point shows its text alone", () => {
    render(part());
    expect(all("a.gw-points-point").every((a) => a.hidden)).toBe(true);
    expect(buttons().every((b) => !b.hidden)).toBe(true);
    expect(shown()).toEqual(["Smoothed by hand."]);
    fireEvent.click(buttons()[2]!);
    expect(shown()).toEqual(["Left bare."]);
    expect(buttons().map((b) => b.getAttribute("aria-pressed"))).toEqual(["false", "false", "true"]);
  });
  test("steps go round, and arrow keys move the point and the focus", () => {
    render(part());
    fireEvent.click(document.querySelector('[data-step="-1"]')!);
    expect(shown()).toEqual(["Left bare."]);
    expect(document.querySelector(".gw-points-count")!.textContent).toBe("3 / 3");
    buttons()[2]!.focus();
    fireEvent.keyDown(buttons()[2]!, { key: "ArrowRight" });
    expect(document.activeElement).toBe(buttons()[0]);
    expect(shown()).toEqual(["Smoothed by hand."]);
  });
  test("a point named in the address is the one shown", () => {
    document.body.innerHTML = renderToStaticMarkup(part());
    history.replaceState(null, "", "#" + all(".gw-points-item")[1]!.id);
    enhanceLabelledPicture(document.querySelector<HTMLElement>(".gw-points")!);
    expect(shown()).toEqual(["Wood ash."]);
  });
  test("twice does nothing twice, and it can be taken off", () => {
    document.body.innerHTML = renderToStaticMarkup(part());
    const root = document.querySelector<HTMLElement>(".gw-points")!;
    const off = enhanceLabelledPicture(root);
    expect(enhanceLabelledPicture(root)).toBe(off);
    fireEvent.click(document.querySelector('[data-step="1"]')!);
    expect(shown()).toEqual(["Wood ash."]);
    off();
    expect(shown()).toHaveLength(3);
    expect(all("a.gw-points-point").every((a) => !a.hidden)).toBe(true);
    expect(buttons().every((b) => b.hidden && !b.hasAttribute("aria-pressed"))).toBe(true);
  });
  test("axe finds nothing with the script on", async () => {
    render(<main>{part()}</main>);
    const result = await axe.run(document.body, { rules: { "color-contrast": { enabled: false }, region: { enabled: false } } });
    expect(result.violations.map((v) => v.id)).toEqual([]);
  });
  test("not more than six points", () => {
    render(<LabelledPicture points={Array.from({ length: 8 }, (_, i) => ({ name: `n${i}`, text: "t", x: i * 10, y: 50 }))} image="/a.svg" />);
    expect(buttons()).toHaveLength(6);
  });
});
