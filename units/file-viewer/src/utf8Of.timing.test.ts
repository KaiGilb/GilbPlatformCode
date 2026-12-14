// The UTF-16 decode on the page thread (`utf8Of`) may not be slower than linear in the file. It is given the worst 5 MiB the SVG scans were
// attacked with (a prefix repeated, unclosed quotes, comments and tags, long runs of white space before a failing character). A quadratic pass
// takes minutes at 5 MiB, a linear one tens of ms. The limit follows the machine: an input passes when ms <= max(LIMIT_MS, FACTOR x calibration),
// where the calibration is the time, measured right before, of a plain pass over the same string. An input over its limit is timed up to 4
// more times, each with a fresh calibration, and fails only if every time is over. FV_SCAN_SIZE shrinks the input for a quick look.
// This is the `utf8Of (UTF-16)` row of the source's svgScan.timing.test.ts; the svg-note unit holds the rows of the SVG scans.
import { appendFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { utf8Of } from "./useFileViewPhase";

const SIZE = Number(process.env.FV_SCAN_SIZE ?? 5 * 1024 * 1024);
const SCALE = SIZE / (5 * 1024 * 1024);
const LIMIT_MS = 150 * SCALE + 10;
const SCAN_FACTOR = 40;
const RERUNS = 4;

let sink = 0;
/** ms for a plain linear pass over the string: the larger of touching every character and encoding it. */
function calibrate(text: string): number {
  let t = performance.now();
  let sum = 0;
  for (let i = 0; i < text.length; i++) sum += text.charCodeAt(i);
  sink += sum;
  const loop = performance.now() - t;
  t = performance.now();
  sink += new TextEncoder().encode(text).length;
  return Math.max(loop, performance.now() - t);
}

/** The inputs a function is timed on: [label, text], built one at a time (all of them at once would be several GB). */
function* inputs(): Generator<[string, string]> {
  for (const [head, tail] of HEADS) {
    for (const unit of UNITS) yield [`${JSON.stringify(head)} + ${JSON.stringify(unit)} x + ${JSON.stringify(tail)}`, head + rep(unit, SIZE - head.length - tail.length) + tail];
  }
}

/** Times fn on every input; returns the rows still over max(limitMs, factor x calibration) after the reruns, and a line for every input (its best run). */
async function slowRows(fn: (s: string) => unknown, rows: () => Iterable<[string, string]>, limitMs: number, factor: number): Promise<{ slow: string[]; all: string[] }> {
  const slow: string[] = [];
  const all: string[] = [];
  for (const [label, text] of rows()) {
    let best = Infinity;
    let bestCal = 0;
    let ok = false;
    for (let run = 0; run <= RERUNS && !ok; run++) {
      const cal = calibrate(text);
      const t = performance.now();
      await fn(text);
      const ms = performance.now() - t;
      if (ms < best) { best = ms; bestCal = cal; }
      ok = ms <= Math.max(limitMs, factor * cal);
    }
    all.push(`${best.toFixed(0).padStart(6)} ms (calibration ${bestCal.toFixed(1)} ms)  ${label}`);
    if (!ok) slow.push(`${label}: ${best.toFixed(0)} ms, calibration ${bestCal.toFixed(1)} ms`);
  }
  return { slow, all };
}

const rep = (unit: string, size = SIZE): string => unit.repeat(Math.ceil(size / unit.length)).slice(0, size);

/** Each unit is repeated to fill the input; the heads put it where each function reads. */
const UNITS = [
  "font:", "font-family=", "font-family:", "font-weight:", "font-style=", 'font="', 'style="', "@media{", ":not(", "\\", "/*", "*/", "&#", "&#x", "&#1",
  "<", ">", "<!ENTITY a \"", "<!ENTITY a '", "<!ENTITY ", "<style>", "<style", "<style>a{", "<text>", "<text ", "<tspan", "<foreignObject", "<set", "<script",
  "[", "]", "[a", "[a^=", '"', "'", ";", " ", ";  ", "{", "}", "a{", "a{b:c;", "a{transform:", ":", "(", ")", "<![CDATA[", "]]>", "data:", "  1", "x ", "\u4e2d",
  "a{font:12px  ", "a{transform:rotate(1)  ", "font-family:\"x'", "font-family:'x\"", "font:1 a ", "font:12px/", "font:1", "1", "1 ", "12px/1.2 ", "=", "[a=b i]", "[a*=", "a[b=c  i", "\r", "\u2028", "font-family:a", "k:v ", "~", "a~", "\n", "\t", ",", "x,", '"x",', "!important", "a{x:1}", ".a:not(b){x:1}", "a>b+c ",
];
/** [what comes before the repeated unit, what comes after it]: the tail closes what the head opened, so the scans that need a closed block run too. */
const HEADS: [string, string][] = [
  ["", ""],
  ["<svg>", ""],
  ["<svg><style>", ""],
  ["<svg><style>", "{k:v}</style></svg>"],
  ["<svg><style>a{", "}</style></svg>"],
  ["<svg><style>a{", ""],
  ["<svg><text>", "</text></svg>"],
  ['<svg><text font-family="', '">a</text></svg>'],
  ["<svg><text><tspan>", ""],
  ['<svg><g style="', '"/></svg>'],
  ['<svg><g font="', '"/></svg>'],
  ["<svg><style>a{font:12px", "}</style></svg>"],
  ["<svg><style>a{font:", "}</style></svg>"],
  ["<svg><style>a{transform:rotate(1)", "}</style></svg>"],
  ["<svg><style>a{transform:", "}</style></svg>"],
  ["<svg><style>a{font-family:", ";}</style><text>a</text></svg>"],
  ["<svg><style>x[", "]{k:v}</style></svg>"],
  ["<svg><style>/*", ""],
  ['<svg><style>a{x:"', ""],
  ['<svg><!DOCTYPE x [<!ENTITY a "', ""],
  ['<svg><!DOCTYPE x [<!ENTITY a "', '">]>'],
];

describe("the UTF-16 decode is linear (150 ms or 40 x calibration at 5 MiB)", () => {
  it("utf8Of (UTF-16): no worst input takes over the limit", async () => {
    const { slow, all } = await slowRows((s) => utf8Of(new TextEncoder().encode(s).buffer as ArrayBuffer), inputs, LIMIT_MS, SCAN_FACTOR);
    // FV_SCAN_REPORT=<file> appends the five slowest inputs to that file, to show how near the limit they are.
    if (process.env.FV_SCAN_REPORT) appendFileSync(process.env.FV_SCAN_REPORT, `utf8Of (UTF-16) (${all.length} inputs) slowest:\n${all.sort().reverse().slice(0, 5).join("\n")}\n`);
    expect(slow).toEqual([]);
  }, 1_800_000);
});
