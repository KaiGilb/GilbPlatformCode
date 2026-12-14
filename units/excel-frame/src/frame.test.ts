// @vitest-environment node
// What the build plugin needs of a frame viewer: `src/excel.ts` has a default export that is a function taking the host, and the package entry hands out the same one.
// The shim and the library are replaced by small fakes (the shim patches Blob and Worker on the global object when it loads).
import { describe, expect, it, vi } from "vitest";

vi.mock("@kaigilb/gilbplatformcode-office-frame-kit/shim", () => ({ resolver: { allow: () => "blob:wasm", allowed: () => [] } }));
vi.mock("@silurus/ooxml/xlsx", () => ({ XlsxViewer: class {} }));

import start from "./excel";
import * as entry from "./index";

describe("the frame viewer's entry", () => {
  it("has a default export that is a function named start and takes the host", () => {
    expect(typeof start).toBe("function");
    expect(start.name).toBe("start");
    expect(start.length).toBe(1);
  });
  it("is the default export of the package entry too", () => {
    expect(entry.default).toBe(start);
  });
});

describe("BAD_SHEET", () => {
  it("is the sentence with no host name in it", async () => {
    const { BAD_SHEET } = await import("./excel");
    expect(BAD_SHEET).toBe("The app can't show this sheet.");
    expect(BAD_SHEET).not.toMatch(/gilb/i);
  });
  it("is the same sentence at the package entry", () => {
    expect(entry.BAD_SHEET).toBe("The app can't show this sheet.");
  });
  it("has no host name anywhere in the source (the package names of the units it imports aside)", async () => {
    const { readFileSync } = await import("node:fs");
    const code = readFileSync(new URL("./excel.ts", import.meta.url), "utf8");
    expect(code.replace(/@kaigilb\/gilbplatformcode-/g, "")).not.toMatch(/gilb/i);
  });
});
