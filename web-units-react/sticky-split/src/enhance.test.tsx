import { afterEach, describe, expect, test, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import ts from "typescript";
import { StickySplit, enhanceStickySplit } from "./index";

const points = ["One", "Two", "Three"].map((title) => ({ title, body: `${title}.`, image: "/a.png" }));
/** The server's HTML, with the pictures' tops where the test puts them. */
function page(tops: number[]) {
  document.body.innerHTML = renderToStaticMarkup(<StickySplit title="How" points={points} />);
  const root = document.querySelector<HTMLElement>(".gw-split")!;
  const items = [...root.querySelectorAll<HTMLElement>(".gw-split-item")];
  items.forEach((item, i) => (item.getBoundingClientRect = () => ({ top: tops[i]! }) as DOMRect));
  return { root, items, rows: [...root.querySelectorAll<HTMLElement>(".gw-split-point")] };
}
const lit = (rows: HTMLElement[]) => rows.map((r) => (r.hasAttribute("data-on") ? 1 : 0)).join("");
const scroll = async () => {
  window.dispatchEvent(new Event("scroll"));
  await new Promise((r) => requestAnimationFrame(() => r(null)));
};
afterEach(() => {
  vi.restoreAllMocks();
  document.body.innerHTML = "";
});

describe("enhanceStickySplit", () => {
  test("lights the point of the last picture whose top passed the middle, also after a jump", async () => {
    vi.spyOn(window, "innerHeight", "get").mockReturnValue(800);
    const tops = [100, 900, 1700];
    const { root, items, rows } = page(tops);
    const off = enhanceStickySplit(root);
    expect(lit(rows)).toBe("100");
    tops.splice(0, 3, -1500, -700, 100);
    await scroll();
    expect(lit(rows)).toBe("001");
    expect(items.map((i) => i.hasAttribute("data-on"))).toEqual([false, false, true]);
    expect([...root.querySelectorAll("[aria-current]")].map((a) => a.textContent)).toEqual(["Three"]);
    tops.splice(0, 3, -700, 400, 1200);
    await scroll();
    expect(lit(rows)).toBe("010");
    off();
  });
  test("a second call adds nothing; off takes everything away", () => {
    const { root, rows } = page([0, 900, 1800]);
    const add = vi.spyOn(window, "addEventListener");
    const off = enhanceStickySplit(root);
    expect(enhanceStickySplit(root)).toBe(off);
    expect(add.mock.calls.filter((c) => c[0] === "scroll")).toHaveLength(1);
    const before = root.outerHTML;
    off();
    expect(root.hasAttribute("data-live")).toBe(false);
    expect(lit(rows)).toBe("000");
    expect(root.querySelector("[aria-current]")).toBeNull();
    expect(before).toContain("data-live");
  });
  test("markup that is not the part's is left alone", () => {
    document.body.innerHTML = '<div><ol class="gw-split-items"><li class="gw-split-item"></li></ol></div>';
    const div = document.querySelector("div")!;
    enhanceStickySplit(div)();
    expect(div.hasAttribute("data-live")).toBe(false);
  });
  test("it writes no words and is under 2 KB compressed", () => {
    const source = readFileSync(join(process.cwd(), "src", "enhance.ts"), "utf8");
    const js = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022, removeComments: true } }).outputText;
    expect(js).not.toMatch(/innerHTML|textContent/);
    expect(gzipSync(js).length).toBeLessThan(2048);
  });
});
