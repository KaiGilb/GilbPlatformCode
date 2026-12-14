// @vitest-environment node
// What the build plugin needs of a frame viewer: `src/svg.ts` has a default export that is a function taking the host, and the package entry hands out the same one.
import { describe, expect, it } from "vitest";
import start from "./svg";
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
