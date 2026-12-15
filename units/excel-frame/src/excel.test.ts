// @vitest-environment jsdom
// The Excel viewer's own logic, with silurus replaced by a small fake (silurus itself is proved in real browsers by scripts/meter/fileview-office-proof.mjs).
import { readFileSync } from "node:fs";
import path from "node:path";
import { strToU8, unzipSync, zipSync } from "fflate";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type Opts = { onSheetChange?: (i: number, n: number) => void; onScaleChange?: (s: number) => void; onError?: (e: Error) => void; hiddenSheetMode?: string; xlsxWorksheetLimits?: Record<string, number>; wasmUrl?: string };
const world = vi.hoisted(() => ({ instances: [] as unknown[], names: ["One", "Two"] as string[], loadError: null as unknown, loaded: [] as ArrayBuffer[] }));

vi.mock("@kaigilb/gilbplatformcode-office-frame-kit/shim", () => ({ resolver: { allow: () => "blob:wasm", allowed: () => [] } }));
vi.mock("@silurus/ooxml/xlsx", () => {
  class FakeViewer {
    sheetIndex = 0;
    scale = 1;
    sheetNames: string[] = [];
    destroyed = false;
    calls: string[] = [];
    el: HTMLElement;
    opts: Opts;
    constructor(el: HTMLElement, opts: Opts) {
      this.el = el;
      this.opts = opts;
      world.instances.push(this);
    }
    get sheetCount() {
      return this.sheetNames.length;
    }
    get visibleSheetCount() {
      return this.sheetNames.length;
    }
    async load(data: ArrayBuffer) {
      world.loaded.push(data);
      if (world.loadError) throw world.loadError;
      this.sheetNames = [...world.names];
      const c = this.el.ownerDocument.createElement("canvas");
      c.width = 200;
      c.height = 100;
      this.el.appendChild(c);
      const tabs = this.el.ownerDocument.createElement("div");
      tabs.textContent = this.sheetNames.join(" ");
      this.el.appendChild(tabs);
    }
    async goToSheet(i: number) {
      this.sheetIndex = i;
      this.opts.onSheetChange?.(i, this.sheetNames.length);
    }
    async nextSheet() {
      this.calls.push("next");
      await this.goToSheet(Math.min(this.sheetIndex + 1, this.sheetNames.length - 1));
    }
    async prevSheet() {
      this.calls.push("prev");
      await this.goToSheet(Math.max(this.sheetIndex - 1, 0));
    }
    getScale() {
      return this.scale;
    }
    setScale(s: number) {
      this.scale = s;
      this.opts.onScaleChange?.(s);
    }
    async findText(q: string) {
      this.calls.push("find:" + q);
      return q === "x" ? [{ matchIndex: 0 }, { matchIndex: 1 }] : [];
    }
    async findNext() {
      return { matchIndex: 0 };
    }
    async findPrev() {
      return { matchIndex: 1 };
    }
    clearFind() {
      this.calls.push("clear");
    }
    destroy() {
      this.destroyed = true;
    }
  }
  return { XlsxViewer: FakeViewer };
});

import start, { SHEET_LIMITS, TOO_BIG_SHEET } from "./excel";
import type { OfficeHost } from "@kaigilb/gilbplatformcode-office-frame-kit/host";

type Fake = { opts: Opts; sheetIndex: number; scale: number; destroyed: boolean; calls: string[]; goToSheet: (i: number) => Promise<void> };
const viewers = () => world.instances as Fake[];

const NS = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';
function xlsx(sheets: Array<{ name: string; xml: string; state?: string }>): ArrayBuffer {
  const files: Record<string, Uint8Array> = {
    "[Content_Types].xml": strToU8("<Types/>"),
    "xl/workbook.xml": strToU8(`<workbook ${NS}><sheets>${sheets.map((s, i) => `<sheet name="${s.name}" sheetId="${i + 1}"${s.state ? ` state="${s.state}"` : ""} r:id="rId${i + 1}"/>`).join("")}</sheets></workbook>`),
    "xl/_rels/workbook.xml.rels": strToU8(`<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="x/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join("")}</Relationships>`),
  };
  sheets.forEach((s, i) => (files[`xl/worksheets/sheet${i + 1}.xml`] = strToU8(s.xml)));
  const z = zipSync(files);
  return z.buffer.slice(z.byteOffset, z.byteOffset + z.byteLength) as ArrayBuffer;
}
const small = (n = 3) => `<worksheet ${NS}><sheetData><row>${"<c/>".repeat(n)}</row></sheetData></worksheet>`;
const huge = `<worksheet ${NS}><sheetData><row>${"<c/>".repeat(2_000_001)}</row></sheetData></worksheet>`;

function makeHost(file: ArrayBuffer) {
  const sent: Array<Record<string, unknown>> = [];
  let cmd: ((n: string, v?: number | string | boolean) => void) | null = null;
  const root = document.createElement("div");
  document.body.appendChild(root);
  const host: OfficeHost = {
    file,
    name: "t.xlsx",
    root,
    send: (m) => void sent.push(m),
    assets: { "xlsx_parser_bg.wasm": new ArrayBuffer(8) },
    theme: {},
    onTheme: () => undefined,
    onCmd: (f) => void (cmd = f),
    need: async () => null,
  };
  return { host, sent, root, cmd: (n: string, v?: number | string | boolean) => cmd?.(n, v), last: (type: string) => [...sent].reverse().find((m) => m.type === type) };
}
const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));
const lineOf = (root: HTMLElement) => root.querySelector<HTMLElement>("#fv-sheetline")!;

beforeEach(() => {
  world.instances.length = 0;
  world.loaded.length = 0;
  world.names = ["One", "Two"];
  world.loadError = null;
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
  document.body.innerHTML = "";
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("excel.ts: errors", () => {
  it.each([
    ["encrypted", "locked"],
    ["invalid-password", "locked"],
    ["not-ooxml", "unreadable"],
    ["ooxml-resource-limit", "too-big"],
  ])("a file silurus refuses with %s is shown as %s", async (code, want) => {
    world.loadError = Object.assign(new Error("x"), { code });
    const h = makeHost(xlsx([{ name: "One", xml: small() }]));
    await start(h.host);
    expect(h.sent).toEqual([{ type: "error", code: want }]);
  });
  it("says failed when the parser's wasm did not arrive", async () => {
    const h = makeHost(xlsx([{ name: "One", xml: small() }]));
    h.host.assets = {};
    await start(h.host);
    expect(h.sent).toEqual([{ type: "error", code: "failed" }]);
  });
  it("opens silurus with the bake-off's settings", async () => {
    const h = makeHost(xlsx([{ name: "One", xml: small() }]));
    await start(h.host);
    expect(viewers()[0]!.opts).toMatchObject({ hiddenSheetMode: "skip", xlsxWorksheetLimits: SHEET_LIMITS, wasmUrl: "blob:wasm" });
    expect(SHEET_LIMITS).toEqual({ maxRows: 1048576, maxCells: 2000000, maxOwnedUtf8Bytes: 268435456, maxJsonBytes: 536870912 });
  });
});

describe("excel.ts: state", () => {
  it("sends sheet, sheets, sheetName and scale with shown, and counts only the sheets that are shown", async () => {
    world.names = ["One", "Hidden", "Three"];
    const h = makeHost(xlsx([{ name: "One", xml: small() }, { name: "Hidden", xml: small(), state: "hidden" }, { name: "Three", xml: small() }]));
    await start(h.host);
    expect(h.last("shown")).toEqual({ type: "shown", state: { sheet: 1, sheets: 2, sheetName: "One", scale: 1 } });
    await viewers()[0]!.goToSheet(2);
    await tick(150);
    expect(h.last("state")).toEqual({ type: "state", state: { sheet: 2, sheets: 2, sheetName: "Three", scale: 1 } });
  });
  it("steps sheets and zoom through silurus", async () => {
    const h = makeHost(xlsx([{ name: "One", xml: small() }, { name: "Two", xml: small() }]));
    await start(h.host);
    h.cmd("nextSheet");
    await tick(150);
    expect(viewers()[0]!.calls).toContain("next");
    expect(h.last("state")).toMatchObject({ state: { sheet: 2, sheetName: "Two" } });
    h.cmd("zoom", 1);
    await tick(150);
    expect(h.last("state")).toMatchObject({ state: { scale: 1.25 } });
    h.cmd("zoom", -1);
    h.cmd("zoom", -1);
    await tick(150);
    expect(h.last("state")).toMatchObject({ state: { scale: 0.75 } });
  });
  it("finds, steps through matches and closes Find", async () => {
    const h = makeHost(xlsx([{ name: "One", xml: small() }]));
    await start(h.host);
    h.cmd("find", "x");
    await tick(150);
    expect(h.last("state")).toMatchObject({ state: { matches: 2, match: 1 } });
    h.cmd("findPrev");
    await tick(150);
    expect(h.last("state")).toMatchObject({ state: { matches: 2, match: 2 } });
    h.cmd("findClose");
    await tick(150);
    expect((h.last("state") as { state: Record<string, unknown> }).state.matches).toBeUndefined();
    expect(viewers()[0]!.calls).toContain("clear");
  });
});

describe("excel.ts: a sheet that is too big", () => {
  it("empties it before silurus reads anything, says so in the box with Download, and keeps every tab usable", async () => {
    world.names = ["First", "Big", "Third"];
    const h = makeHost(xlsx([{ name: "First", xml: small() }, { name: "Big", xml: huge }, { name: "Third", xml: small() }]));
    await start(h.host);
    // silurus was given a file in which the big sheet is empty.
    const given = world.loaded[0]!;
    expect(given.byteLength).toBeLessThan(200_000);
    expect(new TextDecoder().decode(unzipSync(new Uint8Array(given))["xl/worksheets/sheet2.xml"])).toContain("<sheetData/>");
    expect(lineOf(h.root).style.display).not.toBe("flex");
    // Next sheet: the line comes up with the words and the Download button, and says so in the state.
    h.cmd("nextSheet");
    await tick(150);
    expect(lineOf(h.root).style.display).toBe("flex");
    expect(lineOf(h.root).textContent).toContain(TOO_BIG_SHEET);
    expect(h.last("state")).toMatchObject({ state: { sheet: 2, sheetName: "Big", sheetLine: true } });
    lineOf(h.root).querySelector("button")!.click();
    expect(h.sent).toContainEqual({ type: "wantDownload" });
    // The tabs stay: the next sheet opens, the line goes, and back again.
    h.cmd("nextSheet");
    await tick(150);
    expect(lineOf(h.root).style.display).not.toBe("flex");
    expect(h.last("state")).toMatchObject({ state: { sheet: 3, sheetName: "Third" } });
    h.cmd("prevSheet");
    h.cmd("prevSheet");
    await tick(150);
    expect(h.last("state")).toMatchObject({ state: { sheet: 1, sheetName: "First" } });
    expect(lineOf(h.root).style.display).not.toBe("flex");
  });
  it("puts the line up from the start when the first sheet is the big one", async () => {
    world.names = ["Big", "Two"];
    const h = makeHost(xlsx([{ name: "Big", xml: huge }, { name: "Two", xml: small() }]));
    await start(h.host);
    expect(lineOf(h.root).style.display).toBe("flex");
    expect(h.last("shown")).toMatchObject({ state: { sheet: 1, sheetLine: true } });
  });
  it("when silurus refuses a sheet after it was opened, empties that sheet, makes the viewer again on the same sheet and keeps the line", async () => {
    world.names = ["One", "Two", "Three"];
    const h = makeHost(xlsx([{ name: "One", xml: small() }, { name: "Two", xml: small(40) }, { name: "Three", xml: small() }]));
    await start(h.host);
    await viewers()[0]!.goToSheet(1);
    viewers()[0]!.opts.onError?.(Object.assign(new Error("limit"), { code: "ooxml-resource-limit" }));
    await tick(200);
    expect(viewers().length).toBe(2);
    expect(viewers()[0]!.destroyed).toBe(true);
    expect(viewers()[1]!.sheetIndex).toBe(1);
    expect(new TextDecoder().decode(unzipSync(new Uint8Array(world.loaded[1]!))["xl/worksheets/sheet2.xml"])).toContain("<sheetData/>");
    expect(lineOf(h.root).style.display).toBe("flex");
    expect(lineOf(h.root).textContent).toContain(TOO_BIG_SHEET);
    h.cmd("nextSheet");
    await tick(150);
    expect(lineOf(h.root).style.display).not.toBe("flex");
    expect(h.last("state")).toMatchObject({ state: { sheet: 3, sheetName: "Three" } });
  });
});

describe("excel.ts: source", () => {
  const code = readFileSync(path.resolve(__dirname, "excel.ts"), "utf8");
  const bare = code.replace(/\/\/.*$/gm, "");
  it("imports the resolver's shim before the library", () => {
    const imports = code.split("\n").filter((l) => l.startsWith("import "));
    expect(imports[0]).toContain('"@kaigilb/gilbplatformcode-office-frame-kit/shim"');
    expect(imports.findIndex((l) => l.includes("@silurus/ooxml"))).toBeGreaterThan(0);
  });
  it("asks for no web font and no address, and runs nothing from the workbook", () => {
    expect(bare).not.toMatch(/\bfonts\s*:/);
    expect(bare).not.toMatch(/googleFonts|fontFiles|fontCss|fontResolver/);
    expect(bare).not.toMatch(/\bfetch\s*\(|new\s+Worker\s*\(|https?:\/\/|\beval\s*\(|new\s+Function\s*\(/);
  });
  it("sends an outside link to the app instead of opening a window", () => {
    expect(bare).toMatch(/window\.open\s*=/);
    expect(bare).toContain('type: "link"');
  });
  it("has the sheet commands and no page command", () => {
    for (const c of ["prevSheet", "nextSheet", "zoom", "find", "findNext", "findPrev", "findClose"]) expect(bare).toContain(`"${c}"`);
    expect(bare).not.toContain('case "page"');
  });
});
