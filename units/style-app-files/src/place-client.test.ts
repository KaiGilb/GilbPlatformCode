// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";

// vitest runs in the unit folder; import.meta.url is not a file URL under jsdom.
const clientSource = readFileSync(path.join(process.cwd(), "src/place-client.js"), "utf8");

type H = { buildLine(el: Element, loc?: { pathname: string; hash: string }): string; clean(v: string, max?: number): string };
function load(opts: object = {}): H {
  let h: H | undefined;
  new Function("__gsOpts", "__gsExport", clientSource)({ button: false, ...opts }, (x: H) => (h = x));
  return h!;
}
const loc = (pathname: string, hash = "") => ({ pathname, hash });
const page = (html: string) => {
  document.body.innerHTML = html;
};
const h = load();
const fields = (line: string) => Object.fromEntries(line.split(" | ").slice(1).map((f) => [f.slice(0, f.indexOf("=")), f.slice(f.indexOf("=") + 1)]));

beforeEach(() => {
  document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); // ends a pick mode a test before left on
  document.body.innerHTML = "";
});

describe("the gs-place v1 line", () => {
  it("builds the contract's example, fields in order", () => {
    page(`<main aria-label="Settings"><h2>Account</h2><section><p>x</p><button data-gs-src="src/pages/Settings.tsx:42">Save   changes</button></section></main>`);
    const line = h.buildLine(document.querySelector("button")!, loc("/settings"));
    expect(line).toBe('gs-place v1 | page=/settings | in=Account | el=button "Save changes" | src=src/pages/Settings.tsx:42 | css=section > button');
  });
  it("adds the hash route when the app has one", () => {
    page(`<button>Go</button>`);
    expect(fields(h.buildLine(document.querySelector("button")!, loc("/", "#/inbox/3"))).page).toBe("/#/inbox/3");
    expect(fields(h.buildLine(document.querySelector("button")!, loc("/", "#section"))).page).toBe("/");
  });
  it("replaces | newlines and control characters with a space, and a double quote with a single quote", () => {
    page(`<button>a | b\nc\u0007d "quoted"</button>`);
    const line = h.buildLine(document.querySelector("button")!, loc("/"));
    expect(fields(line).el).toBe(`button "a b c d 'quoted'"`);
    expect(line.split(" | ")).toHaveLength(4);
  });
  it("cuts a value at 80 characters with an ellipsis, the whole el value included", () => {
    page(`<h1>${"H".repeat(120)}</h1><p>${"p".repeat(300)}</p>`);
    const f = fields(h.buildLine(document.querySelector("p")!, loc("/")));
    expect(f.in).toHaveLength(80);
    expect(f.in!.endsWith("…")).toBe(true);
    expect(f.el).toHaveLength(80);
    expect(f.el!.endsWith('…"')).toBe(true);
  });
  it("leaves src out when the element has none, and never gives an absolute path", () => {
    page(`<button>a</button><button data-gs-src="/Users/me/app/src/A.tsx:3">b</button>`);
    for (const b of document.querySelectorAll("button")) expect(h.buildLine(b, loc("/"))).not.toContain("src=");
  });
  it("gives near from the nearest stamped ancestor when the element has no stamp, never both src and near", () => {
    page(`<main data-gs-src="src/App.tsx:9"><div data-gs-src="src/Card.tsx:3"><button>Go</button><button data-gs-src="src/Card.tsx:5">Own</button></div></main>`);
    const [a, b] = [...document.querySelectorAll("button")].map((e) => h.buildLine(e, loc("/")));
    expect(a).toMatch(/ \| near=src\/Card\.tsx:3 \| css=/);
    expect(a).not.toContain("src=");
    expect(b).toMatch(/ \| src=src\/Card\.tsx:5 \| css=/);
    expect(b).not.toContain("near=");
    page(`<div><button>Go</button></div>`);
    expect(h.buildLine(document.querySelector("button")!, loc("/"))).not.toMatch(/near=|src=/);
  });
  it("applies the path rule to src and near: no leading slash, tilde, drive letter or .. segment; brackets, parentheses and spaces are fine", () => {
    const line = (v: string) => {
      page(`<p data-gs-src="${v}">x</p>`);
      return h.buildLine(document.querySelector("p")!, loc("/"));
    };
    expect(line("src/routes/[id]/page.tsx:12")).toContain("src=src/routes/[id]/page.tsx:12");
    expect(line("app/(auth)/My Files/login.tsx:1")).toContain("src=app/(auth)/My Files/login.tsx:1");
    for (const bad of ["/abs/A.tsx:1", "~/A.tsx:1", "C:/A.tsx:1", "../A.tsx:1", "src/../A.tsx:1"]) expect(line(bad)).not.toMatch(/src=|near=/);
  });
  it("leaves src and near out, never cuts them: over 80 characters, a colon, backtick, < or | in the path", () => {
    const line = (v: string, own = true) => {
      page(own ? `<p data-gs-src="${v}">x</p>` : `<div data-gs-src="${v}"><p>x</p></div>`);
      return h.buildLine(document.querySelector("p")!, loc("/"));
    };
    const long = "src/" + "d/".repeat(36) + "a.tsx:12";
    expect(long.length).toBeGreaterThan(80);
    expect(line(long)).not.toMatch(/src=|near=|\u2026 \|/);
    expect(line(long, false)).not.toMatch(/src=|near=/);
    expect(line("src/" + "d/".repeat(33) + "a.tsx:12")).toContain("src=");
    for (const bad of ["src/a:b.tsx:1", "src/a`b.tsx:1", "src/a<b.tsx:1", "src/a|b.tsx:1", "src/a.tsx", "src/a.tsx:x"]) {
      expect(line(bad)).not.toMatch(/src=|near=/);
      expect(line(bad, false)).not.toMatch(/src=|near=/);
    }
    expect(line("src/a.tsx:12", false)).toContain("near=src/a.tsx:12");
  });
  it("replaces a double quote with a single quote in in, from a heading or a landmark label", () => {
    page(`<h2>Probe "quoted" heading</h2><p>x</p>`);
    expect(fields(h.buildLine(document.querySelector("p")!, loc("/"))).in).toBe("Probe 'quoted' heading");
    page(`<nav aria-label='The "main" menu'><a href="/x">Home</a></nav>`);
    expect(fields(h.buildLine(document.querySelector("a")!, loc("/"))).in).toBe("The 'main' menu");
  });
  it("takes in from the nearest heading before the element, h1 to h3 only", () => {
    page(`<h1>Top</h1><h2>Billing</h2><h4>Minor</h4><div><button>Pay</button></div>`);
    expect(fields(h.buildLine(document.querySelector("button")!, loc("/"))).in).toBe("Billing");
  });
  it("takes in from a landmark's aria-label when that is nearer than a heading, and leaves it out when there is none", () => {
    page(`<h1>Top</h1><nav aria-label="Main menu"><a href="/x">Home</a></nav>`);
    expect(fields(h.buildLine(document.querySelector("a")!, loc("/"))).in).toBe("Main menu");
    page(`<div><button>Alone</button></div>`);
    expect(h.buildLine(document.querySelector("button")!, loc("/"))).not.toContain("in=");
  });
  it("names an element by aria-label, placeholder or alt when it has no text", () => {
    page(`<button aria-label="Close"></button><input placeholder="Your name"><img alt="Logo" src="x.png">`);
    const els = [...document.body.children];
    expect(els.map((e) => fields(h.buildLine(e, loc("/"))).el)).toEqual([`button "Close"`, `input "Your name"`, `img "Logo"`]);
  });
  it("builds a short css path from an id, or from a landmark, at most 5 steps, with nth-of-type only where needed", () => {
    page(`<div id="app"><ul><li>a</li><li><span><b><i><u><s>deep</s></u></i></b></span></li></ul></div>`);
    expect(fields(h.buildLine(document.querySelector("li:nth-child(2)")!, loc("/"))).css).toBe("#app > ul > li:nth-of-type(2)");
    expect(fields(h.buildLine(document.querySelector("s")!, loc("/"))).css!.split(" > ")).toHaveLength(5);
    page(`<main><section><p>one</p><p>two</p></section></main>`);
    expect(fields(h.buildLine(document.querySelectorAll("p")[1]!, loc("/"))).css).toBe("section > p:nth-of-type(2)");
  });
  it("keeps the whole line within 400 characters", () => {
    const deep = `<h1>${"T".repeat(200)}</h1><main id="${"m".repeat(70)}"><section><div><div><div><p data-gs-src="${"d/".repeat(38)}a.tsx:1">${"x".repeat(200)}</p></div></div></div></section></main>`;
    page(deep);
    expect(h.buildLine(document.querySelector("p")!, loc("/" + "q".repeat(300))).length).toBeLessThanOrEqual(400);
  });
});

describe("the picker UI", () => {
  async function start(opts: object = {}) {
    document.body.innerHTML = `<main><h2>Account</h2><button id="b" data-gs-src="src/A.tsx:7">Save</button></main>`;
    delete (window as unknown as { __gsPlacePicker?: boolean }).__gsPlacePicker;
    new Function("__gsOpts", "__gsExport", clientSource)(opts, undefined);
  }
  const ui = () => document.querySelector("[data-gs-place-ui]") as HTMLElement | null;

  it("does nothing at all until the button or the shortcut is used, and the button can be turned off", async () => {
    await start({ button: false });
    expect(ui()).toBeNull();
    document.dispatchEvent(new KeyboardEvent("keydown", { code: "KeyP", altKey: true, shiftKey: true }));
    expect(ui()).not.toBeNull();
    expect(ui()!.shadowRoot!.querySelector("button")!.getAttribute("aria-pressed")).toBe("true");
  });
  it("picks a click, swallows it, copies the line, and ends pick mode with Escape also leaving it", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    await start({});
    const app = vi.fn();
    document.getElementById("b")!.addEventListener("click", app);
    ui()!.shadowRoot!.querySelector("button")!.click();
    document.getElementById("b")!.dispatchEvent(new MouseEvent("mousemove", { bubbles: true }));
    document.getElementById("b")!.click();
    expect(app).not.toHaveBeenCalled();
    expect(writeText).toHaveBeenCalledTimes(1);
    expect(writeText.mock.calls[0]![0]).toMatch(/^gs-place v1 \| page=\/ \| in=Account \| el=button "Save" \| src=src\/A\.tsx:7 \| css=#b$/);
    await vi.waitFor(() => expect(ui()!.shadowRoot!.textContent).toContain("Place copied. Paste it into 'Where in your app?' in GilbApp."));
    document.getElementById("b")!.click();
    expect(app).toHaveBeenCalledTimes(1);
    ui()!.shadowRoot!.querySelector("button")!.click();
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    document.getElementById("b")!.click();
    expect(app).toHaveBeenCalledTimes(2);
  });
  it("in pick mode no pointer, mouse or touch event reaches the app, and a click on a frame copies nothing", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    await start({});
    const b = document.getElementById("b")!;
    const seen: string[] = [];
    const types = ["pointerdown", "pointerup", "mousedown", "mouseup", "click", "dblclick", "contextmenu", "touchstart"];
    for (const t of types) b.addEventListener(t, () => seen.push(t));
    // an app's own React-style handlers sit on the document, in the capture phase too
    for (const t of types) document.addEventListener(t, () => seen.push("doc-" + t));
    ui()!.shadowRoot!.querySelector("button")!.click();
    seen.length = 0; // the press on the picker's own button is not the app's
    for (const t of [...types.filter((x) => x !== "click"), "click"]) b.dispatchEvent(new Event(t, { bubbles: true, cancelable: true }));
    expect(seen).toEqual([]);
    expect(writeText).toHaveBeenCalledTimes(1); // only the click picked
    // pick mode has ended after the click: the app hears everything again
    for (const t of types) b.dispatchEvent(new Event(t, { bubbles: true, cancelable: true }));
    expect(seen.filter((x) => !x.startsWith("doc-")).sort()).toEqual([...types].sort());
    document.querySelector("main")!.insertAdjacentHTML("beforeend", `<iframe id="f"></iframe>`);
    ui()!.shadowRoot!.querySelector("button")!.click();
    writeText.mockClear();
    document.getElementById("f")!.click();
    expect(writeText).not.toHaveBeenCalled();
    expect(ui()!.shadowRoot!.textContent).toContain("Can't pick inside a frame. Open that page on its own.");
  });
  it("keys: ArrowUp outlines the parent, ArrowDown goes back, Enter copies the outlined element, the pill shows the keys; the toast ignores the pointer", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    await start({});
    const key = (k: string) => document.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true }));
    const b = ui()!.shadowRoot!.querySelector("button")!;
    expect(b.textContent).toContain("Pick a place");
    b.click();
    expect(b.textContent).toContain("\u2191 parent \u00b7 Enter copy \u00b7 Esc stop");
    document.getElementById("b")!.dispatchEvent(new MouseEvent("mousemove", { bubbles: true }));
    key("ArrowUp");
    key("Enter");
    await vi.waitFor(() => expect(writeText).toHaveBeenCalledTimes(1));
    expect(writeText.mock.calls[0]![0]).toContain('el=main');
    expect(writeText.mock.calls[0]![0]).not.toContain("el=button");
    const status = ui()!.shadowRoot!.querySelector("[role=status]") as HTMLElement;
    expect(status.style.pointerEvents).toBe("none");
    b.click();
    document.getElementById("b")!.dispatchEvent(new MouseEvent("mousemove", { bubbles: true }));
    key("ArrowUp");
    key("ArrowDown");
    key("Enter");
    await vi.waitFor(() => expect(writeText).toHaveBeenCalledTimes(2));
    expect(writeText.mock.calls[1]![0]).toContain('el=button "Save"');
  });
  it("at rest the button is a small round icon, and its words show on hover or focus", async () => {
    await start({});
    const b = ui()!.shadowRoot!.querySelector("button")!;
    const words = b.querySelector("span") as HTMLElement;
    expect(b.style.height).toBe("28px");
    expect(b.style.borderRadius).toBe("999px");
    expect(words.style.display).toBe("none");
    b.dispatchEvent(new MouseEvent("mouseenter"));
    expect(words.style.display).toBe("inline");
    b.dispatchEvent(new MouseEvent("mouseleave"));
    expect(words.style.display).toBe("none");
    b.dispatchEvent(new Event("focus"));
    expect(words.style.display).toBe("inline");
  });
  it("shows the line selected in a box when the clipboard fails", async () => {
    Object.defineProperty(navigator, "clipboard", { value: { writeText: vi.fn().mockRejectedValue(new Error("no")) }, configurable: true });
    await start({});
    ui()!.shadowRoot!.querySelector("button")!.click();
    document.getElementById("b")!.click();
    await vi.waitFor(() => expect(ui()!.shadowRoot!.querySelector("textarea")).not.toBeNull());
    expect(ui()!.shadowRoot!.querySelector("textarea")!.value).toMatch(/^gs-place v1 \| /);
  });
});
