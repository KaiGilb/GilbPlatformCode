// The package entry and the export map. The frame units import the kit by these names, so a name that goes missing breaks them.
// shim.ts and scrollFrame.ts are not imported here: loading shim.ts patches Blob and Worker on the global object.
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import * as kit from "./index";

const unit = fileURLToPath(new URL("..", import.meta.url));
const pkg = JSON.parse(readFileSync(unit + "package.json", "utf8")) as { exports: Record<string, string> };

describe("the package entry", () => {
  it("exports the host contract helpers, the resolver and the pre-pass, and not the shim or the scrolling frame", () => {
    expect(Object.keys(kit).sort()).toEqual([
      "FIT_MAX_SCALE",
      "MAX_PICTURES_SNIFFED",
      "MAX_REWRITE_BYTES",
      "MAX_UNZIPPED_BYTES",
      "STATE_EVERY_MS",
      "ZOOM_STEPS",
      "cappedFit",
      "classifyOfficeError",
      "createResolver",
      "declaredSize",
      "decodable",
      "nextZoom",
      "prepass",
      "workerPrologue",
    ]);
  });
});

describe("the export map", () => {
  it("names the entry, the five source files the frame units import, and package.json", () => {
    expect(Object.keys(pkg.exports).sort()).toEqual([".", "./host", "./package.json", "./prepass", "./resolver", "./scrollFrame", "./shim"]);
  });
  it("points every name at a file that exists", () => {
    for (const target of Object.values(pkg.exports)) expect(existsSync(unit + target), target).toBe(true);
  });
});
