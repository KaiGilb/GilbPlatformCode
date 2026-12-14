// downloadFileToDisk reads the file without a bound, then saves it by clicking a link that carries its name, and puts the address back on the next tick.
// The source has no test of this function alone (its download tests go through the Attachments page, which is left out); these arms pin what it does.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { downloadFileToDisk } from "./saveFile";
import { setAuth } from "../test/authHost";

const AT = "https://v.example.test/base/e/f1";
let fetchMock: ReturnType<typeof vi.fn>;
let create: ReturnType<typeof vi.fn>;
let revoke: ReturnType<typeof vi.fn>;
let clicked: Array<{ href: string; download: string; connected: boolean }>;

beforeEach(() => {
  setAuth();
  vi.useFakeTimers();
  fetchMock = vi.fn(async () => new Response("hello", { status: 200, headers: { "content-type": "text/plain" } }));
  vi.stubGlobal("fetch", fetchMock);
  create = vi.fn(() => "blob:made/1");
  revoke = vi.fn();
  vi.stubGlobal("URL", Object.assign(URL, { createObjectURL: create, revokeObjectURL: revoke }));
  clicked = [];
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
    clicked.push({ href: this.getAttribute("href") ?? "", download: this.download, connected: this.isConnected });
  });
});
afterEach(() => vi.useRealTimers());

describe("downloadFileToDisk", () => {
  it("clicks one link with the object address and the file's name, and the link is in the page while it is clicked", async () => {
    const out = await downloadFileToDisk("f1", "report.txt", AT);
    expect(out.kind).toBe("ok");
    expect(clicked).toEqual([{ href: "blob:made/1", download: "report.txt", connected: true }]);
    expect(document.querySelector("a[download]")).toBeNull(); // taken out again
  });
  it("reads the file without a bound: a large answer is saved", async () => {
    fetchMock.mockImplementation(async () => new Response(new Uint8Array(10), { status: 200, headers: { "content-length": String(900 * 1024 * 1024) } }));
    expect((await downloadFileToDisk("f1", "big.bin", AT)).kind).toBe("ok");
    expect(clicked).toHaveLength(1);
  });
  it("puts the object address back on the next tick, not before the click", async () => {
    await downloadFileToDisk("f1", "report.txt", AT);
    expect(revoke).not.toHaveBeenCalled();
    vi.runAllTimers();
    expect(revoke).toHaveBeenCalledWith("blob:made/1");
  });
  it("saves nothing for an outcome that is not ok, and returns it", async () => {
    fetchMock.mockImplementation(async () => new Response("", { status: 404 }));
    const out = await downloadFileToDisk("f1", "report.txt", AT);
    expect(out.kind).toBe("gone");
    expect(clicked).toHaveLength(0);
    expect(create).not.toHaveBeenCalled();
  });
  it("with no entity URI a 404 is `unaddressed` (the default for `at` is null)", async () => {
    fetchMock.mockImplementation(async () => new Response("", { status: 404 }));
    expect((await downloadFileToDisk("f1", "report.txt")).kind).toBe("unaddressed");
  });
});
