import { describe, expect, it } from "vitest";
import { newestSol, writesOntology } from "./ontologyModel";

describe("newestSol", () => {
  it("compares number by number: 6.10 beats 6.2 beats 6", () => {
    expect(newestSol(["gpt-6-sol", "gpt-6.2-sol", "gpt-6.10-sol"])).toBe("gpt-6.10-sol");
    expect(newestSol(["gpt-6.10-sol", "gpt-6.2-sol", "gpt-6-sol"])).toBe("gpt-6.10-sol");
    expect(newestSol(["gpt-6-sol", "gpt-6.2-sol"])).toBe("gpt-6.2-sol");
    expect(newestSol(["gpt-6.2-sol", "gpt-10-sol", "gpt-9.9.9-sol"])).toBe("gpt-10-sol");
  });
  it("the live list today gives gpt-6.2-sol", () => {
    expect(newestSol(["gpt-6.3-astra", "gpt-6.2-astra", "gpt-6.2-sol", "gpt-6.1-terra", "gpt-6.1-sol", "gpt-6-astra", "gpt-6-sol", "gpt-6-luna", "gpt-5.6-luna"])).toBe("gpt-6.2-sol");
  });
  it("ignores junk ids, other lines and non-strings; empty gives undefined", () => {
    expect(newestSol([])).toBeUndefined();
    expect(newestSol(["gpt-6.3-astra", "sol", "gpt-sol", "gpt-6.-sol", "gpt-6.2-sol-x", "x-gpt-6-sol", "GPT-7-sol", 7, null, {}])).toBeUndefined();
    expect(newestSol([5, "gpt-6-sol", undefined])).toBe("gpt-6-sol");
  });
});

describe("writesOntology", () => {
  it("true for any one of the four tools, by name or function.name", () => {
    for (const n of ["mint_term", "mint_taxa", "change_term", "refuse_term"]) {
      expect(writesOntology([{ name: "read_record" }, { name: n }])).toBe(true);
      expect(writesOntology([{ type: "function", function: { name: n } }])).toBe(true);
    }
  });
  it("false for other tools, bad shapes and non-lists", () => {
    expect(writesOntology([{ name: "read_record" }, { name: "run_named_role" }])).toBe(false);
    expect(writesOntology([null, 3, "mint_term", {}, { name: 5 }, { function: null }])).toBe(false);
    expect(writesOntology(undefined)).toBe(false);
    expect(writesOntology({ name: "mint_term" })).toBe(false);
    expect(writesOntology([])).toBe(false);
  });
});
