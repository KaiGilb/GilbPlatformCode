import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { render } from "@testing-library/react";
import { createElement } from "react";
import * as unit from "./index";
import type { TextMarks } from "./index";

// Vitest runs from the unit folder (npm test); jsdom gives import.meta.url a non-file scheme.
const here = (rel: string) => resolve(process.cwd(), rel);

const EXPECTED = ["PIECED_OVER_CHARS", "PIECE_CHARS", "PIECE_LINES", "TextView", "decodeText", "default"];

describe("the unit's exports", () => {
  it("are exactly this list (TextMarks is a type, so it is not a value)", () => {
    expect(Object.keys(unit).sort()).toEqual([...EXPECTED].sort());
  });
  it("the default export is the TextView component", () => {
    expect(unit.default).toBe(unit.TextView);
  });
  it("TextMarks is exported from the entry: a value of that type draws its hits in <mark>", () => {
    const marks: TextMarks = { starts: [0, 6], length: 5, at: 1 };
    const { container } = render(createElement(unit.TextView, { text: "hello world", wrap: false, marks }));
    const found = container.querySelectorAll("mark");
    expect([...found].map((m) => m.textContent)).toEqual(["hello", "world"]);
    expect(found[1].getAttribute("data-current")).toBe("true");
    expect(found[0].getAttribute("data-current")).toBeNull();
  });
  it("TextMarks has the shape starts, length, at (the source line, kept word for word)", () => {
    expect(readFileSync(here("src/textMarks.ts"), "utf8").trim()).toBe(
      "export type TextMarks = { starts: number[]; length: number; at: number };",
    );
  });
});

describe("the ./decodeText subpath", () => {
  it("is mapped in package.json to a file of its own", () => {
    const pkg = JSON.parse(readFileSync(here("package.json"), "utf8"));
    expect(pkg.exports["./decodeText"]).toBe("./src/decodeText.ts");
  });
  it("that file imports nothing, so React is not pulled in", () => {
    const text = readFileSync(here("src/decodeText.ts"), "utf8");
    expect(text).not.toMatch(/\bimport\b/);
    expect(text).not.toMatch(/\breact\b/i);
    expect(text).not.toMatch(/\brequire\s*\(/);
  });
  it("decodeText from the subpath file is the same function the entry exports", async () => {
    const sub = await import("./decodeText");
    expect(sub.decodeText).toBe(unit.decodeText);
  });
});
