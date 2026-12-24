// The button's text, links to a place on a page, and corners that follow the site.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test } from "vitest";
import { SectionMenu } from "./SectionMenu";
import { currentSectionId, type WebMenu } from "./menu";

const menu: WebMenu = { sections: [{ id: "/", label: "Home", to: "/" }, { id: "/#menu", label: "Food", to: "/#menu" }, { id: "/about/", label: "About", to: "/about/" }] };
const draw = (node: React.ReactNode) => {
  const host = document.createElement("div");
  host.innerHTML = renderToStaticMarkup(node);
  return { text: host.querySelector(".gw-menu-trigger-label")!.textContent, name: host.querySelector("summary")!.getAttribute("aria-label")!, host };
};

describe("the button's text", () => {
  test("is the section you are in unless asked otherwise", () => {
    const d = draw(<SectionMenu menu={menu} currentPath="/about/" />);
    expect([d.text, d.name]).toEqual(["About", "Go to — you are on About"]);
  });
  test("can be the word Menu, and the accessible name begins with it", () => {
    const d = draw(<SectionMenu menu={menu} currentPath="/about/" triggerText="menu" labels={{ menu: "Meny" }} />);
    expect(d.text).toBe("Meny");
    expect(d.name.startsWith("Meny")).toBe(true);
    expect(d.name).toContain("About");
    expect(draw(<SectionMenu menu={menu} currentPath="/x/" triggerText="menu" />).name).toBe("Menu");
  });
});

test("a link to a place on a page is never the current page", () => {
  expect(currentSectionId(menu, "/")).toBe("/");
  expect(currentSectionId({ sections: [{ id: "a", label: "A", to: "/#menu" }] }, "/")).toBeUndefined();
  const { host } = draw(<SectionMenu menu={menu} currentPath="/" />);
  expect([...host.querySelectorAll("[aria-current]")].map((e) => e.getAttribute("href"))).toEqual(["/"]);
});

test("every round corner in the panel comes from the site's corner", () => {
  const css = readFileSync(join(process.cwd(), "src", "section-menu.css"), "utf8");
  for (const value of [...css.matchAll(/border-radius: ([^;]+);/g)].map((m) => m[1]!)) expect(value).toContain("var(--gw-menu-radius)");
});
