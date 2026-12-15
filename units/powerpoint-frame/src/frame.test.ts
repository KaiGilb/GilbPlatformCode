// @vitest-environment node
// What the build plugin needs of a frame viewer: `src/powerpoint.ts` has a default export that is a function taking the host, and the package entry hands out the same one.
// The shim and the library are replaced by small fakes (the shim patches Blob and Worker on the global object when it loads).
import { describe, expect, it, vi } from "vitest";

vi.mock("@kaigilb/gilbplatformcode-office-frame-kit/shim", () => ({ resolver: { allow: () => "blob:wasm", allowed: () => [] } }));
vi.mock("@silurus/ooxml/pptx", () => ({ PptxScrollViewer: class {} }));

import start from "./powerpoint";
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
