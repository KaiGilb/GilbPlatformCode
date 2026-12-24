import { afterEach, describe, expect, test, vi } from "vitest";
import { cleanup, fireEvent, render } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { ClosingWindow } from "./index";
import { letters } from "./fit";

const root = () => document.querySelector<HTMLElement>(".gw-window")!;
const all = (s: string) => [...document.querySelectorAll<HTMLElement>(s)];
const CSS = readFileSync(join(process.cwd(), "src", "closing-window.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
afterEach(cleanup);

describe("ClosingWindow", () => {
  test("the words are the heading, the caption one level lower, then text and link", () => {
    render(<ClosingWindow title={["Washed this", "morning"]} image="a.jpg" caption="The shed" text="Two people." linkLabel="Visit" linkTo="/visit/" />);
    expect(document.querySelector("h2")!.textContent).toBe("Washed this morning");
    expect(document.querySelector("h3")!.textContent).toBe("The shed");
    expect(document.querySelector(".gw-window-text")!.textContent).toBe("Two people.");
    expect(document.querySelector("a")!.getAttribute("href")).toBe("/visit/");
    expect(root().getAttribute("aria-labelledby")).toBe(document.querySelector("h2")!.id);
  });
  test("no caption, text or link: no notes; a link needs both label and address", () => {
    render(<ClosingWindow title="x" linkLabel="Visit" />);
    expect(all(".gw-window-notes, a")).toHaveLength(0);
  });
  test("focus, priority, heading level and the host's link", () => {
    const Link = ({ to, ...p }: { to?: string }) => <a data-to={to} {...p} />;
    render(<ClosingWindow title={["Washed this", "morning"]} image="a.jpg" caption="The shed" text="Two people." linkLabel="Visit" linkTo="/visit/" focus="20% 30%" priority headingLevel={1} linkComponent={Link} />);
    expect(document.querySelector<HTMLElement>(".gw-window-picture")!.style.getPropertyValue("--gw-window-focus")).toBe("20% 30%");
    expect(document.querySelector("img")!.getAttribute("fetchpriority")).toBe("high");
    expect(all("h1")).toHaveLength(1);
    expect(document.querySelector("a")!.getAttribute("data-to")).toBe("/visit/");
  });
  test("phone lines are drawn beside the wide ones", () => {
    render(<ClosingWindow title={["a b"]} phoneLines={["a", "b"]} />);
    expect(all(".gw-window-phone .gw-window-line")).toHaveLength(2);
  });
});

describe("still and closing", () => {
  const still = CSS.slice(0, CSS.indexOf("@supports"));
  const moving = CSS.slice(CSS.indexOf("@supports"), CSS.indexOf("@keyframes"));
  test("closing is only for a screen with scroll support, without reduced motion or forced colours", () => {
    expect(moving).toContain("@media screen and (prefers-reduced-motion: no-preference) and (forced-colors: none)");
  });
  test("the still form is the small picture, with nothing clipped, faded or moved", () => {
    expect(still).toContain("width: 36vw; height: 62vh");
    expect(still).not.toMatch(/clip-path|animation|sticky|(^|[;{\s])(opacity|visibility|translate):/);
  });
  test("the picture is closed by clip-path only, never scaled", () => {
    const frames = CSS.slice(CSS.indexOf("@keyframes gw-window-close"), CSS.indexOf("@keyframes gw-window-leave"));
    expect(frames).toContain("clip-path: inset(");
    expect(frames).not.toMatch(/scale|transform|width|height/);
  });
});

describe("the ground", () => {
  test("page, ink and accent are classes; any other colour is a variable; ink sets the words", () => {
    for (const g of ["page", "ink", "accent"]) {
      render(<ClosingWindow title="x" ground={g} />);
      expect(root().classList.contains(`gw-window-on-${g}`)).toBe(true);
      expect(root().getAttribute("style") ?? "").not.toContain("--gw-ground");
      cleanup();
    }
    render(<ClosingWindow title="x" ground="#123456" ink="#fedcba" />);
    expect(root().classList.contains("gw-window-on-own")).toBe(true);
    expect(root().style.getPropertyValue("--gw-ground")).toBe("#123456");
    expect(root().style.getPropertyValue("--gw-ink")).toBe("#fedcba");
  });
});
describe("the letter count", () => {
  test("longest line, wide letters and capitals count more, rounded up", () => {
    expect(letters(["abc", "abcdef"])).toBe(6);
    expect(letters(["mm"])).toBe(3);
    expect(letters(["Åker"])).toBe(5);
    expect(letters([""])).toBe(1);
  });
});
