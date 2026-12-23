import { describe, expect, test } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { readFileSync } from "node:fs";
import { DeviceFrame } from "./index";

const draw = (node: React.ReactNode) => {
  const el = document.createElement("div");
  el.innerHTML = renderToStaticMarkup(node).replace(/<link [^>]*>/g, "");
  return el;
};
const shot = { image: "/s.png", alt: "Front page" };

describe("DeviceFrame, browser", () => {
  test("three dots and the domain sit over the picture; the bar is hidden; the picture has its alt", () => {
    const el = draw(<DeviceFrame {...shot} domain="example.test" />);
    expect(el.querySelectorAll(".gw-device-dot")).toHaveLength(3);
    expect(el.querySelector(".gw-device-domain")!.textContent).toBe("example.test");
    expect(el.querySelector(".gw-device-bar")!.getAttribute("aria-hidden")).toBe("true");
    expect(el.querySelector("img")!.getAttribute("alt")).toBe("Front page");
    expect(draw(<DeviceFrame {...shot} />).querySelector(".gw-device-domain")).toBeNull();
  });
  test("a plain block without a url; with one, a link in a new tab", () => {
    expect(draw(<DeviceFrame {...shot} />).firstElementChild!.tagName).toBe("DIV");
    const a = draw(<DeviceFrame {...shot} url="https://example.test/" />).firstElementChild!;
    expect([a.tagName, a.getAttribute("href"), a.getAttribute("target"), a.getAttribute("rel")]).toEqual(["A", "https://example.test/", "_blank", "noopener"]);
  });
  test("a smaller picture under 640 px only when given", () => {
    expect(draw(<DeviceFrame {...shot} />).querySelector("source")).toBeNull();
    const s = draw(<DeviceFrame {...shot} imagePhone="/p.png" />).querySelector("source")!;
    expect([s.getAttribute("media"), s.getAttribute("srcset")]).toEqual(["(max-width: 639px)", "/p.png"]);
  });
  test("lazy by default, eager when asked; the size only when given", () => {
    const img = draw(<DeviceFrame {...shot} />).querySelector("img")!;
    expect([img.getAttribute("loading"), img.getAttribute("width")]).toEqual(["lazy", null]);
    const set = draw(<DeviceFrame {...shot} eager imageWidth={1200} imageHeight={800} />).querySelector("img")!;
    expect([set.getAttribute("loading"), set.getAttribute("width"), set.getAttribute("height")]).toEqual(["eager", "1200", "800"]);
  });
  test("an empty alt is drawn as given", () => {
    expect(draw(<DeviceFrame image="/s.png" alt="" />).querySelector("img")!.getAttribute("alt")).toBe("");
  });
});

describe("DeviceFrame, phone", () => {
  test("the island sits on a status bar and the picture starts below it; 780 by 1688; no browser bar", () => {
    const el = draw(<DeviceFrame {...shot} device="iphone" domain="example.test" />);
    expect(el.querySelector(".gw-device-island")).not.toBeNull();
    const img = el.querySelector("img")!;
    expect([img.className, img.getAttribute("width"), img.getAttribute("height")]).toEqual(["gw-device-phone-img gw-device-has-island", "780", "1688"]);
    expect(el.querySelector(".gw-device-bar, .gw-device-domain")).toBeNull();
  });
  test("bezel draws no island; the phone can be a link", () => {
    const el = draw(<DeviceFrame {...shot} device="iphone" chrome="bezel" url="https://example.test/" />);
    expect(el.querySelector(".gw-device-island")).toBeNull();
    expect(el.querySelector("img")!.className).toBe("gw-device-phone-img");
    expect(el.firstElementChild!.tagName).toBe("A");
  });
  test("the site's own picture in both frames", () => {
    for (const device of ["browser", "iphone"] as const) {
      const el = draw(<DeviceFrame image="/s.png" alt="x" device={device} picture={<img src="/own.webp" alt="Own" />} />);
      expect([...el.querySelectorAll("img")].map((i) => i.getAttribute("src"))).toEqual(["/own.webp"]);
    }
  });
  test("the hover lift is turned off under reduced motion", () => {
    expect(readFileSync("src/device-frame.css", "utf8")).toContain("@media (prefers-reduced-motion: reduce) { a.gw-device-link:hover { transform: none; } }");
  });
});
