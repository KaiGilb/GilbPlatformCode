// Find inside the Markdown viewer's own page.
import { describe, expect, it, vi } from "vitest";
import { attachMdFind, createMdFinder, MAX_MD_MATCHES } from "./mdFind";
import { renderMarkdown } from "../test/mdRender";

const page = (md: string) => {
  const el = document.createElement("div");
  el.appendChild(renderMarkdown(document, md)!);
  document.body.appendChild(el);
  return el;
};
const texts = (el: HTMLElement) => [...el.querySelectorAll("mark.find")].map((m) => m.textContent);

describe("createMdFinder", () => {
  it("marks every match, case-insensitively, and reports the count and the first as the current one", () => {
    const el = page("Alpha beta\n\nalpha *ALPHA* gamma");
    const report = vi.fn();
    const f = createMdFinder(document, el, report);
    f.find("alpha");
    expect(texts(el)).toEqual(["Alpha", "alpha", "ALPHA"]);
    expect(report).toHaveBeenLastCalledWith({ matches: 3, match: 1 });
    expect(el.querySelectorAll("mark.find.cur").length).toBe(1);
    expect(el.querySelector("mark.find.cur")).toBe(el.querySelector("mark.find"));
  });

  it("goes next and previous, round the ends", () => {
    const el = page("a a a");
    const report = vi.fn();
    const f = createMdFinder(document, el, report);
    f.find("a");
    f.next();
    expect(report).toHaveBeenLastCalledWith({ matches: 3, match: 2 });
    f.next();
    f.next();
    expect(report).toHaveBeenLastCalledWith({ matches: 3, match: 1 });
    f.prev();
    expect(report).toHaveBeenLastCalledWith({ matches: 3, match: 3 });
  });

  it("reports no matches as zero, and marks nothing", () => {
    const el = page("hello");
    const report = vi.fn();
    createMdFinder(document, el, report).find("zzz");
    expect(report).toHaveBeenLastCalledWith({ matches: 0, match: 0 });
    expect(texts(el)).toEqual([]);
  });

  it("close takes every mark away and gives the page back whole, with the same text", () => {
    const el = page("one two one\n\n- one **bold one**");
    const before = el.textContent;
    const html = el.innerHTML;
    const report = vi.fn();
    const f = createMdFinder(document, el, report);
    f.find("one");
    expect(texts(el).length).toBe(4);
    f.close();
    expect(el.querySelectorAll("mark.find").length).toBe(0);
    expect(el.textContent).toBe(before);
    expect(el.innerHTML).toBe(html);
    expect(report).toHaveBeenLastCalledWith({});
  });

  it("searching again replaces the marks of the search before", () => {
    const el = page("cat dog cat");
    const f = createMdFinder(document, el, vi.fn());
    f.find("cat");
    f.find("dog");
    expect(texts(el)).toEqual(["dog"]);
  });

  it("takes what is typed as words, not as a pattern, and makes no markup from the page's text", () => {
    const el = page("a.b axb (x) and <i>raw</i>");
    const f = createMdFinder(document, el, vi.fn());
    f.find("a.b");
    expect(texts(el)).toEqual(["a.b"]);
    f.find("<i>");
    expect(texts(el)).toEqual(["<i>"]);
    expect(el.querySelector("i")).toBeNull();
    f.find("(x");
    expect(texts(el)).toEqual(["(x"]);
  });

  it("stops marking at a fixed number of matches", () => {
    const el = page("x ".repeat(MAX_MD_MATCHES + 500));
    const report = vi.fn();
    createMdFinder(document, el, report).find("x");
    expect(el.querySelectorAll("mark.find").length).toBe(MAX_MD_MATCHES);
    expect(report).toHaveBeenLastCalledWith({ matches: MAX_MD_MATCHES, match: 1 });
  });

  it("refresh runs the last search again over what is on the page now, keeping the place", () => {
    const el = page("k k");
    const report = vi.fn();
    const f = createMdFinder(document, el, report);
    f.find("k");
    f.next();
    el.appendChild(Object.assign(document.createElement("p"), { textContent: "k" }));
    f.refresh();
    expect(texts(el).length).toBe(3);
    expect(report).toHaveBeenLastCalledWith({ matches: 3, match: 2 });
  });
});

describe("attachMdFind", () => {
  function host() {
    const handlers: Array<(name: string, value?: number | string | boolean) => void> = [];
    const send = vi.fn();
    return { send, onCmd: (f: (n: string, v?: number | string | boolean) => void) => void handlers.push(f), cmd: (n: string, v?: number | string | boolean) => handlers.forEach((h) => h(n, v)) };
  }

  it("answers find, findNext, findPrev and findClose, and says its state", () => {
    const el = page("go go go");
    const h = host();
    attachMdFind(document, el, h);
    h.cmd("find", "go");
    expect(h.send).toHaveBeenLastCalledWith({ type: "state", state: { matches: 3, match: 1 } });
    h.cmd("findNext");
    expect(h.send).toHaveBeenLastCalledWith({ type: "state", state: { matches: 3, match: 2 } });
    h.cmd("findPrev");
    h.cmd("findPrev");
    expect(h.send).toHaveBeenLastCalledWith({ type: "state", state: { matches: 3, match: 3 } });
    h.cmd("findClose");
    expect(el.querySelectorAll("mark.find").length).toBe(0);
  });

  it("an empty find is a close, and a find with no text value is ignored safely", () => {
    const el = page("go");
    const h = host();
    attachMdFind(document, el, h);
    h.cmd("find", "go");
    h.cmd("find", "");
    expect(el.querySelectorAll("mark.find").length).toBe(0);
    h.cmd("find", 5);
    expect(el.querySelectorAll("mark.find").length).toBe(0);
  });

  it("asks the app to open its Find box on Ctrl+F and Cmd+F", () => {
    const h = host();
    attachMdFind(document, page("x"), h);
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "f", ctrlKey: true, cancelable: true }));
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "F", metaKey: true, cancelable: true }));
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "f" }));
    expect(h.send.mock.calls.filter((c) => c[0].type === "wantFind").length).toBe(2);
  });
});
