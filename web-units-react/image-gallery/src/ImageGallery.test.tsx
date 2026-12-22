import { describe, expect, test } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { ImageGallery } from "./index";

const draw = (node: React.ReactNode) => {
  const el = document.createElement("div");
  el.innerHTML = renderToStaticMarkup(node);
  return el;
};
const images = [{ src: "/a.jpg", alt: "A" }, { src: "/b.jpg", alt: "B" }];

describe("ImageGallery", () => {
  test("one lazy picture per image, in order, each with its own alt", () => {
    const imgs = [...draw(<ImageGallery images={images} />).querySelectorAll("img")];
    expect(imgs.map((i) => [i.getAttribute("src"), i.getAttribute("alt"), i.getAttribute("loading")])).toEqual([["/a.jpg", "A", "lazy"], ["/b.jpg", "B", "lazy"]]);
  });
  test("the heading is an h2, drawn only when given", () => {
    expect(draw(<ImageGallery images={images} />).querySelector("h2")).toBeNull();
    expect(draw(<ImageGallery heading="Work" images={images} />).querySelector("h2")!.textContent).toBe("Work");
  });
  test("a caption is a figcaption; none without words", () => {
    const el = draw(<ImageGallery images={[{ ...images[0]!, caption: "First" }, images[1]!]} />);
    expect([...el.querySelectorAll("figcaption")].map((c) => c.textContent)).toEqual(["First"]);
  });
  test("a tile takes the site's own picture instead", () => {
    const el = draw(<ImageGallery images={[{ src: "/a.jpg", alt: "A", picture: <img src="/own.webp" alt="Own" /> }]} />);
    expect([...el.querySelectorAll("img")].map((i) => i.getAttribute("src"))).toEqual(["/own.webp"]);
  });
  test("layouts change one class and keep the pictures in the order given", () => {
    for (const layout of ["featured", "masonry"] as const) {
      const el = draw(<ImageGallery images={images} layout={layout} />);
      expect(el.querySelector("section")!.className).toBe(`gw-gallery gw-gallery-${layout}`);
      expect([...el.querySelectorAll("img")].map((i) => i.getAttribute("alt"))).toEqual(["A", "B"]);
    }
    expect(draw(<ImageGallery images={images} />).querySelector("section")!.className).toBe("gw-gallery");
  });
});

test("headingLevel", () => {
  expect(draw(<ImageGallery heading="Work" headingLevel={3} images={images} />).querySelector("h3")!.textContent).toBe("Work");
});
