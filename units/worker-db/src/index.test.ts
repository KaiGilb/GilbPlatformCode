/**
 * The unique-violation check through the entry file.
 */
import { describe, expect, it } from "vitest";
import { isUniqueViolation } from "./index";

describe("isUniqueViolation", () => {
  it("is true for a unique failure in the message or the cause, and false otherwise", () => {
    expect(isUniqueViolation(new Error("D1_ERROR: UNIQUE constraint failed: t.id"))).toBe(true);
    expect(isUniqueViolation(new Error("write failed", { cause: new Error("UNIQUE constraint failed: t.c") }))).toBe(true);
    expect(isUniqueViolation(new Error("D1_ERROR: UNIQUE constraint failed: t.c: SQLITE_CONSTRAINT"))).toBe(true);
    expect(isUniqueViolation(new Error("D1_ERROR: NOT NULL constraint failed: t.c: SQLITE_CONSTRAINT"))).toBe(false);
    expect(isUniqueViolation(new Error("write failed", { cause: new Error("constraint failed") }))).toBe(false);
    expect(isUniqueViolation(new Error("no such table"))).toBe(false);
    expect(isUniqueViolation("UNIQUE constraint failed")).toBe(false);
  });
});
