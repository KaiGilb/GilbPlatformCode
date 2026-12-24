import { afterEach, describe, expect, test } from "vitest";
import { cleanup, render } from "@testing-library/react";
import type { ReactNode } from "react";
import { PicturePairs, type PairsPicture } from "./index";

const WORDS = ["One", "Two", "Three", "Four", "Five", "Six", "Seven"];
const pictures = (n: number): PairsPicture[] => WORDS.slice(0, n).map((w) => ({ image: `/${w}.svg`, caption: w }));
const all = (s: string) => [...document.querySelectorAll<HTMLElement>(s)];
const captions = () => all(".gw-pairs-caption").map((e) => e.textContent);
const FakeLink = ({ to, className, children }: { to?: string; className?: string; children?: ReactNode }) => (
  <a href={`#route:${to}`} className={className}>{children}</a>
);
afterEach(cleanup);

describe("pair", () => {
  test("one large and one small; more are further pairs on alternating sides; a last one alone takes the width", () => {
    render(<PicturePairs pictures={pictures(5)} />);
    expect(all(".gw-pairs-two").map((t) => [...t.children].map((c) => c.className.match(/large|small/)![0]).join())).toEqual(["large,small", "large,small"]);
    expect(all(".gw-pairs-two").map((t) => t.classList.contains("gw-pairs-end"))).toEqual([false, true]);
    expect(all(".gw-pairs-full .gw-pairs-caption").map((e) => e.textContent)).toEqual(["Five"]);
    expect(captions()).toEqual(WORDS.slice(0, 5));
  });
  test("side, gap and step", () => {
    render(<PicturePairs pictures={pictures(2)} side="end" gap="touch" step={false} />);
    const two = all(".gw-pairs-two")[0]!;
    expect(["end", "touch", "step"].map((c) => two.classList.contains(`gw-pairs-${c}`))).toEqual([true, true, false]);
  });
});

describe("rooms", () => {
  for (let n = 1; n <= 6; n++)
    test(`${n} pictures: every one drawn once, in the given order, no empty column`, () => {
      render(<PicturePairs look="rooms" pictures={pictures(n)} />);
      expect(captions()).toEqual(WORDS.slice(0, n));
      for (const column of all(".gw-pairs-column")) expect(column.children.length).toBeGreaterThan(0);
    });
  test("the two columns never have a line between them at the same height, before the last", () => {
    for (let n = 3; n <= 6; n++) {
      cleanup();
      render(<PicturePairs look="rooms" pictures={pictures(n)} />);
      const ends = all(".gw-pairs-column").map((c) => {
        let y = 0;
        return [...c.children].slice(0, -1).map((e) => (y += Number((e as HTMLElement).style.getPropertyValue("--gw-pairs-h"))));
      });
      expect(ends[0]!.filter((y) => ends[1]!.includes(y))).toEqual([]);
    }
  });
  test("no more than six", () => {
    render(<PicturePairs look="rooms" pictures={pictures(7)} />);
    expect(captions()).toHaveLength(6);
  });
});

describe("plate", () => {
  const rows = () => all(".gw-pairs-plates").map((r) => `${r.className.match(/alone|wide|three/)![0]}:${r.children.length}`);
  test.each([
    [1, ["alone:1"]],
    [2, ["alone:1", "wide:1"]],
    [3, ["three:3"]],
    [4, ["alone:1", "three:3"]],
    [5, ["alone:1", "wide:1", "three:3"]],
    [7, ["alone:1", "three:3", "three:3"]],
  ])("%i pictures leave no half row", (n, want) => {
    render(<PicturePairs look="plate" pictures={pictures(n)} />);
    expect(rows()).toEqual(want);
    expect(all(".gw-pairs-number").map((e) => e.textContent)).toEqual(WORDS.slice(0, n).map((_, i) => `0${i + 1}`));
  });
  test("single and startAt", () => {
    render(<PicturePairs look="plate" single="wide" startAt={9} pictures={pictures(2)} />);
    expect(rows()).toEqual(["wide:1", "wide:1"]);
    expect(all(".gw-pairs-number").map((e) => e.textContent)).toEqual(["09", "10"]);
  });
});

describe("shared", () => {
  test("only the first picture of a priority scene loads at once", () => {
    render(<PicturePairs priority pictures={pictures(3)} />);
    expect(all("img").map((i) => i.getAttribute("loading"))).toEqual(["eager", "lazy", "lazy"]);
    expect(all("img")[0]!.getAttribute("fetchpriority")).toBe("high");
  });
  test("the site's own picture, the focus, and links", () => {
    render(<PicturePairs linkComponent={FakeLink} pictures={[{ picture: <img src="/own.webp" alt="Own" />, to: "/a/" }, { image: "/b.svg", focus: "20% 80%" }]} />);
    expect(all("a").map((a) => a.getAttribute("href"))).toEqual(["#route:/a/"]);
    expect(all("img").map((i) => [i.getAttribute("src"), i.style.objectPosition])).toEqual([["/own.webp", ""], ["/b.svg", "20% 80%"]]);
  });
  test("heading levels do not skip", () => {
    const named = [{ name: "A" }, { name: "B" }];
    render(<PicturePairs heading="H" pictures={named} />);
    expect([all("h2").length, all("h3").length]).toEqual([1, 2]);
    cleanup();
    render(<PicturePairs pictures={named} />);
    expect(all("h2")).toHaveLength(2);
  });
  test("grounds: a named one is a class, your own color and ink are variables", () => {
    render(<PicturePairs pictures={pictures(1)} ground="ink" />);
    expect(all(".gw-pairs-on-ink")).toHaveLength(1);
    cleanup();
    render(<PicturePairs pictures={pictures(1)} ground="#f2c9b8" ink="#2a1510" />);
    const s = all(".gw-pairs")[0]!;
    expect([s.className.includes("gw-pairs-on-"), s.style.getPropertyValue("--gw-pairs-bg"), s.style.getPropertyValue("--gw-pairs-fg")]).toEqual([false, "#f2c9b8", "#2a1510"]);
  });
});
