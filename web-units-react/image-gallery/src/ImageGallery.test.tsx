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

describe("masonry columns", () => {
  const shapes = [[3, 2], [3, 4], [1, 1], [2, 3], [16, 9]] as const;
  const mixed = (n: number) => Array.from({ length: n }, (_, i) => ({ src: "/a.jpg", alt: `${i}`, width: shapes[i % 5]![0], height: shapes[i % 5]![1] }));
  test("every column gets at least one picture, in order, for 1 to 13 pictures of mixed shapes", () => {
    for (let n = 1; n <= 13; n++) {
      const items = [...draw(<ImageGallery images={mixed(n)} layout="masonry" />).querySelectorAll("figure")];
      for (const k of [2, 3, 4]) {
        const starts = items.flatMap((f, i) => (f.classList.contains(`gw-gallery-start-${k}`) ? [i] : []));
        expect(starts, `${n} pictures, ${k} columns`).toHaveLength(Math.min(k, n) - 1);
        expect(starts).not.toContain(0);
      }
      expect(items.map((f) => f.querySelector("img")!.alt)).toEqual(mixed(n).map((i) => i.alt));
    }
  });
  test("never more columns than pictures", () => {
    const only = (n: number) => draw(<ImageGallery images={mixed(n)} layout="masonry" />).querySelector("figure")!.parentElement!.className;
    expect([1, 2, 3, 4].map(only)).toEqual(["gw-gallery-grid gw-gallery-only-1", "gw-gallery-grid gw-gallery-only-2", "gw-gallery-grid gw-gallery-only-3", "gw-gallery-grid"]);
  });
  test("the sizes decide the runs: a tall picture stands alone", () => {
    const images = [{ src: "/a", alt: "tall", width: 1, height: 3 }, { src: "/b", alt: "b" }, { src: "/c", alt: "c" }, { src: "/d", alt: "d" }];
    const items = draw(<ImageGallery images={images} layout="masonry" />).querySelectorAll("figure");
    expect(items[1]!.classList.contains("gw-gallery-start-2")).toBe(true);
  });
});
