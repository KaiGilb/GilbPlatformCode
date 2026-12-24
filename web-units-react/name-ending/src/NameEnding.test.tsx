import { afterEach, describe, expect, test } from "vitest";
import { cleanup, render } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { ReactNode } from "react";
import { NameEnding } from "./index";
import { halve, room, width } from "./fit";

afterEach(cleanup);
const CSS = readFileSync(join(process.cwd(), "src", "ending.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/\s+/g, " ");
const one = <T extends Element = HTMLElement>(s: string) => document.querySelector<T>(s);
const all = <T extends Element = HTMLElement>(s: string) => [...document.querySelectorAll<T>(s)];
const root = () => one<HTMLElement>(".gw-ending")!;
const v = (name: string) => root().style.getPropertyValue(name);
const FakeLink = ({ to, className, children }: { to?: string; className?: string; children?: ReactNode }) => (
  <a data-to={to} href={to} className={className}>{children}</a>
);
const texts = () => all("svg text:not(.gw-ending-space)").map((t) => t.textContent);
const facts = [
  { label: "Come by", lines: ["14 Harbour Lane"] },
  { label: "Open", lines: ["7 to 15"] },
  { label: "Call", lines: [{ text: "+47 000", href: "tel:+47000" }] },
  { label: "Fourth", lines: ["not shown"] },
];

describe("counting the name", () => {
  test("narrow letters count less and wide ones more", () => {
    expect(width("ili")).toBeLessThan(width("ovn"));
    expect(width("mm")).toBe(3);
    expect(width("MW")).toBe(3.4);
  });
  test("more than eight letters in several words break in two; eight or fewer, or one word, do not", () => {
    expect(halve("Crumb and Kiln Bakery")).toEqual(["Crumb and", "Kiln Bakery"]);
    expect(halve("Kiln House")).toEqual(["Kiln", "House"]);
    expect(halve("Kiln Oven")).toEqual(["Kiln Oven"]);
    expect(halve("Dienstleistungen")).toEqual(["Dienstleistungen"]);
    expect(halve("  ")).toEqual([]);
  });
  test("room for marks above and tails below is kept only where the letters have them", () => {
    expect(room(["Ovn"])).toEqual({ up: 0.82, down: 0.03 });
    expect(room(["Ålpy"])).toEqual({ up: 1.02, down: 0.25 });
  });
});

describe("NameEnding", () => {
  test("the name is live text in SVG, said once, drawn to exactly the width it is given", () => {
    render(<NameEnding name="Crumb and Kiln Bakery" />);
    expect(texts()).toEqual(["Crumb and", "Kiln Bakery"]);
    expect(all("svg").map((s) => s.getAttribute("role"))).toEqual(["none", "none"]);
    expect(one(".gw-ending-name")!.textContent).toBe("Crumb and Kiln Bakery");
    for (const t of all("svg text:not(.gw-ending-space)")) {
      expect([t.getAttribute("textLength"), t.getAttribute("lengthAdjust")]).toEqual(["100%", "spacingAndGlyphs"]);
    }
    expect(all("svg").map((s) => (s as unknown as HTMLElement).style.getPropertyValue("--gw-part"))).toEqual([String(width("Crumb and")), String(width("Kiln Bakery"))]);
    expect(v("--gw-total")).toBe(String(width("Crumb and Kiln Bakery")));
    expect(v("--gw-longest")).toBe(String(width("Kiln Bakery")));
  });
  test("own phone lines replace the split; a very short name is not stretched to fill", () => {
    render(<NameEnding name="The Old Kiln" nameLines={["The Old", "Kiln"]} />);
    expect(texts()).toEqual(["The Old", "Kiln"]);
    cleanup();
    render(<NameEnding name="Ro" />);
    expect(one("svg text")!.getAttribute("textLength")).toBeNull();
    expect(v("--gw-total")).toBe("4");
  });
  test("up to three columns of facts, with addresses as links; the action comes before the facts", () => {
    render(<NameEnding name="x" facts={facts} title="Come" ctaLabel="Order" />);
    expect(all(".gw-ending-fact")).toHaveLength(3);
    expect(one<HTMLAnchorElement>(".gw-ending-fact a")!.getAttribute("href")).toBe("tel:+47000");
    expect(one(".gw-ending-act")!.nextElementSibling!.className).toBe("gw-ending-facts");
    expect(one("h2")!.textContent).toBe("Come");
    expect(one("h1")).toBeNull();
  });
  test("one action: a plain link, the host's link, the site's own, or nothing at all", () => {
    render(<NameEnding name="x" ctaLabel="Order" />);
    expect(one("a")!.getAttribute("href")).toBe("/contact/");
    cleanup();
    render(<NameEnding name="x" ctaLabel="Order" ctaTo="/o/" linkComponent={FakeLink} />);
    expect(one("a")!.getAttribute("data-to")).toBe("/o/");
    cleanup();
    render(<NameEnding name="x" ctaLabel="no"><button type="button">own</button></NameEnding>);
    expect(one("a")).toBeNull();
    expect(one(".gw-ending-act button")).not.toBeNull();
    cleanup();
    render(<NameEnding name="x" />);
    expect(one(".gw-ending-contact")).toBeNull();
  });
  test("it can be the page's footer and hold the site's links, above the name", () => {
    render(<NameEnding as="footer" name="x" footer={<a href="/p/">Privacy</a>} />);
    expect(root().tagName).toBe("FOOTER");
    expect(one(".gw-ending-footer")!.nextElementSibling!.className).toBe("gw-ending-foot");
    cleanup();
    render(<NameEnding name="x" />);
    expect(root().tagName).toBe("SECTION");
    expect(one(".gw-ending-footer")).toBeNull();
  });
  test("ground: accent by default, a name is a class, a colour is a variable", () => {
    render(<NameEnding name="x" />);
    expect(root().className).toContain("gw-ending-ground-accent");
    cleanup();
    render(<NameEnding name="x" ground="#123" ink="#eee" />);
    expect([v("--gw-ending-ground"), v("--gw-ending-ink")]).toEqual(["#123", "#eee"]);
  });
  test("picture form: a lazy picture, the name small as text before the facts, no SVG", () => {
    render(<NameEnding form="picture" name="Kiln House" image="/a.jpg" facts={facts} footer="f" />);
    expect(one("img")!.getAttribute("loading")).toBe("lazy");
    expect(one("svg")).toBeNull();
    expect(one(".gw-ending-inner")!.firstElementChild!.textContent).toBe("Kiln House");
    expect(root().className).not.toContain("gw-ending-ground");
  });
  test("the name form draws no picture", () => {
    render(<NameEnding name="x" image="/a.jpg" />);
    expect(one("img")).toBeNull();
  });
});

describe("the style sheet", () => {
  test("movement: only with a view timeline and no reduced motion, by transform alone", () => {
    expect(CSS).toContain("@supports (animation-timeline: view()) { @media screen and (prefers-reduced-motion: no-preference)");
    expect(CSS).toContain("@keyframes gw-ending-rise { from { transform: translateY(30%); } }");
    expect(CSS.match(/@keyframes/g)).toHaveLength(1);
  });
  test("the display type is the site's", () => {
    expect(CSS).toContain("font-weight: var(--gw-display-weight, var(--site-block-heading-weight, 400))");
  });
});
