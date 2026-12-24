import { afterEach, describe, expect, test, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import ts from "typescript";
import { ShowList, enhanceShowList, type ShowListItem } from "./index";

const items: ShowListItem[] = ["One", "Two", "Three", "Four"].map((name) => ({ name, image: "/a.png", to: "/x/" }));
/** The server's HTML, with the names' tops where the test puts them (each 100 high). */
function page(tops: number[], list = items) {
  vi.spyOn(window, "innerHeight", "get").mockReturnValue(800);
  document.body.innerHTML = renderToStaticMarkup(<ShowList items={list} />);
  const root = document.querySelector<HTMLElement>(".gw-list")!;
  const words = [...root.querySelectorAll<HTMLElement>(".gw-list-words")];
  words.forEach((w, i) => (w.getBoundingClientRect = () => ({ top: tops[i]!, bottom: tops[i]! + 100 }) as DOMRect));
  return { root, words, items: [...root.querySelectorAll<HTMLElement>(".gw-list-item")] };
}
const marked = (list: HTMLElement[], what: string) => list.map((r) => (r.hasAttribute(what) ? 1 : 0)).join("");
const scroll = async () => {
  window.dispatchEvent(new Event("scroll"));
  await new Promise((r) => requestAnimationFrame(() => r(null)));
};
afterEach(() => {
  vi.restoreAllMocks();
  document.body.innerHTML = "";
});

describe("enhanceShowList", () => {
  test("marks the name nearest the middle of the screen, also after a jump", async () => {
    const tops = [350, 650, 950, 1250];
    const { root, items: lis } = page(tops);
    const off = enhanceShowList(root);
    expect(marked(lis, "data-on")).toBe("1000");
    tops.splice(0, 4, -500, -200, 100, 400);
    await scroll();
    expect(marked(lis, "data-on")).toBe("0001");
    expect(marked(lis, "data-shown")).toBe("0001");
    off();
  });
  test("the pointer and keyboard focus choose a name", () => {
    const { root, items: lis, words } = page([350, 650, 950, 1250]);
    const off = enhanceShowList(root);
    words[2]!.querySelector("a")!.dispatchEvent(new Event("pointerover", { bubbles: true }));
    expect(marked(lis, "data-on")).toBe("0010");
    words[1]!.querySelector("a")!.focus();
    expect(marked(lis, "data-on")).toBe("0100");
    off();
  });
  test("a name without a picture keeps the picture before it", async () => {
    const list = items.map((item, i) => (i === 1 ? { name: item.name } : item));
    const tops = [50, 350, 650, 950];
    const { root, items: lis } = page(tops, list);
    const off = enhanceShowList(root);
    expect([marked(lis, "data-on"), marked(lis, "data-shown")]).toEqual(["0100", "1000"]);
    off();
  });
  test("a second call adds nothing; off takes everything away", () => {
    const { root, items: lis } = page([350, 650, 950, 1250]);
    const add = vi.spyOn(window, "addEventListener");
    const off = enhanceShowList(root);
    expect(enhanceShowList(root)).toBe(off);
    expect(add.mock.calls.filter((c) => c[0] === "scroll")).toHaveLength(1);
    off();
    expect(root.hasAttribute("data-live")).toBe(false);
    expect(marked(lis, "data-on") + marked(lis, "data-shown")).toBe("00000000");
  });
  test("markup that is not the part's is left alone", () => {
    document.body.innerHTML = '<div><ol class="gw-list-items"><li class="gw-list-item"></li></ol></div>';
    const div = document.querySelector("div")!;
    enhanceShowList(div)();
    expect(div.hasAttribute("data-live")).toBe(false);
  });
  test("at most 1 KB compressed", () => {
    const js = ts.transpileModule(readFileSync(join(process.cwd(), "src", "enhance.ts"), "utf8"), { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, removeComments: true } }).outputText;
    expect(gzipSync(js).length).toBeLessThan(1024);
  });
});
