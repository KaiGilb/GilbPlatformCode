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
  it("shows the line selected in a box when the clipboard fails", async () => {
    Object.defineProperty(navigator, "clipboard", { value: { writeText: vi.fn().mockRejectedValue(new Error("no")) }, configurable: true });
    await start({});
    ui()!.shadowRoot!.querySelector("button")!.click();
    document.getElementById("b")!.click();
    await vi.waitFor(() => expect(ui()!.shadowRoot!.querySelector("textarea")).not.toBeNull());
    expect(ui()!.shadowRoot!.querySelector("textarea")!.value).toMatch(/^gs-place v1 \| /);
  });
});
