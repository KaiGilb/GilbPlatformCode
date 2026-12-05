import { afterEach, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { readJsonLines } from "./testJsonLines.mjs";

const dirs = [];
const write = (text) => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "jsonlines-"));
  dirs.push(d);
  const f = path.join(d, "log.jsonl");
  if (text !== null) fs.writeFileSync(f, text);
  return f;
};
afterEach(() => { for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true }); });

describe("readJsonLines", () => {
  it("a missing file is [] (or ENOENT with mustExist)", () => {
    const f = write(null);
    expect(readJsonLines(f)).toEqual([]);
    expect(() => readJsonLines(f, { mustExist: true })).toThrow(/ENOENT/);
  });
  it("an empty file is []", () => {
    expect(readJsonLines(write(""))).toEqual([]);
  });
  it("full lines are parsed, with or without a final newline", () => {
    expect(readJsonLines(write('{"a":1}\n{"a":2}\n'))).toEqual([{ a: 1 }, { a: 2 }]);
    expect(readJsonLines(write('{"a":1}\n{"a":2}'))).toEqual([{ a: 1 }, { a: 2 }]);
  });
  it("a half-written last line (no final newline) is skipped", () => {
    expect(readJsonLines(write('{"a":1}\n{"a":'))).toEqual([{ a: 1 }]);
    expect(readJsonLines(write('{"a'))).toEqual([]);
  });
  it("a bad line in the middle throws, naming file and line", () => {
    const f = write('{"a":1}\nnot json\n{"a":3}\n');
    expect(() => readJsonLines(f)).toThrow(new RegExp(`${f.replace(/[\\^$.*+?()[\]{}|]/g, "\\$&")}: line 2`));
    expect(() => readJsonLines(write('{"a":1}\nnot json\n{"a":3}'))).toThrow(/line 2/);
  });
  it("a bad last line that ends with a newline throws", () => {
    expect(() => readJsonLines(write('{"a":1}\n{"a":\n'))).toThrow(/line 2/);
  });
});
