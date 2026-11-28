// Spec: the card's list rule (GilbApp R10-H, decided by Kai-Zen 2026-11-26), moved here in table-core 0.3.0. These are GilbApp's own
// cases (src/lib/base/recordEditStore.test.ts, "R10-H: the list box's text form"), so the same text reads and writes the same list.
import { describe, expect, test } from "vitest";
import { listText, parseListText } from "./cellEdit";

describe("R10-H: the list box's text form", () => {
  const reads: [string, string[]][] = [
    ["wool, winter", ["wool", "winter"]],
    ["a,,b", ["a", "b"]],
    [" , ", []],
    ["", []],
    ['"Smith, John", wool', ["Smith, John", "wool"]],
    ['"say ""hi""", x', ['say "hi"', "x"]],
    ['5" pipe', ['5" pipe']],
    ['"  padded  "', ["  padded  "]],
    ['wool, "a,b"', ["wool", "a,b"]],
  ];
  for (const [text, items] of reads) test(`parseListText ${JSON.stringify(text)}`, () => expect(parseListText(text)).toEqual(items));
  for (const text of ['"open', '"a" b, c']) test(`parseListText refuses ${JSON.stringify(text)}`, () => expect(() => parseListText(text)).toThrow());
  const writes: [string[], string][] = [
    [["wool", "winter", "warm"], "wool, winter, warm"],
    [["Smith, John", "wool"], '"Smith, John", wool'],
    [['say "hi"'], '"say ""hi"""'],
    [["  padded  "], '"  padded  "'],
  ];
  for (const [items, text] of writes) {
    test(`listText ${JSON.stringify(items)}`, () => expect(listText(items)).toBe(text));
    test(`round trip ${JSON.stringify(items)}`, () => expect(parseListText(listText(items))).toEqual(items));
  }
  for (const items of [["a"], ["Smith, John", "wool"], ['say "hi"'], [" lead"], ["a", "b", "c"]]) {
    test(`round trip (brief) ${JSON.stringify(items)}`, () => expect(parseListText(listText(items))).toEqual(items));
  }
});
