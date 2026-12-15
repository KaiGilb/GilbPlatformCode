import { describe, expect, it } from "vitest";
import { cappedFit, classifyOfficeError, FIT_MAX_SCALE, nextZoom } from "./host";

describe("office host", () => {
  it("turns the library's error codes into the app's", () => {
    expect(classifyOfficeError({ code: "encrypted" })).toBe("locked");
    expect(classifyOfficeError({ code: "invalid-password" })).toBe("locked");
    expect(classifyOfficeError({ code: "unsupported-encryption" })).toBe("locked");
    expect(classifyOfficeError({ code: "ooxml-resource-limit" })).toBe("too-big");
    expect(classifyOfficeError({ code: "ooxml-decoded-image-limit" })).toBe("too-big");
    expect(classifyOfficeError({ code: "not-ooxml" })).toBe("unreadable");
    expect(classifyOfficeError({ code: "legacy-binary-format" })).toBe("unreadable");
    expect(classifyOfficeError(new Error("boom"))).toBe("unreadable");
    expect(classifyOfficeError(null)).toBe("unreadable");
    expect(classifyOfficeError("text")).toBe("unreadable");
  });
  it("steps the zoom up and down and stops at the ends", () => {
    expect(nextZoom(1, 1)).toBe(1.25);
    expect(nextZoom(1, -1)).toBe(0.75);
    expect(nextZoom(0.9, 1)).toBe(1);
    expect(nextZoom(4, 1)).toBeUndefined();
    expect(nextZoom(0.25, -1)).toBeUndefined();
  });
  it("caps the first view at 1.5x", () => {
    expect(cappedFit(3)).toBe(FIT_MAX_SCALE);
    expect(cappedFit(0.8)).toBe(0.8);
  });
});
