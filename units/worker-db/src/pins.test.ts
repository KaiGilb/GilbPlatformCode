/** The parts of the check the other test does not reach. */
import { describe, expect, it } from "vitest";
import { isUniqueViolation } from "./index";

describe("isUniqueViolation", () => {
  it("does not mind the case of the words", () => {
    expect(isUniqueViolation(new Error("unique constraint failed: t.id"))).toBe(true);
  });

  it("is false for a thing that only looks like an error", () => {
    expect(isUniqueViolation({ message: "UNIQUE constraint failed: t.id" })).toBe(false);
  });
});
