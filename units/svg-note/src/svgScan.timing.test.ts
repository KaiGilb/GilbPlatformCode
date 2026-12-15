// No scan that runs on the page thread (svgNote and what it calls, the UTF-16 decode) or on the sealed frame's thread (facesFor) may be slower
// than linear in the file. Each function is given the worst 5 MiB it was attacked with (a prefix repeated, unclosed quotes, comments and tags, long runs of
// white space before a failing character). A quadratic scan takes minutes at 5 MiB, a linear one tens of ms: over 1,000 times apart.
// The limit follows the machine: an input passes when ms <= max(LIMIT_MS, FACTOR x calibration), where the calibration is the time, measured right
// before, of a plain pass over the same string (the larger of a charCodeAt loop and TextEncoder.encode). A slow or loaded Mac or CI runner raises both together.
// FACTOR is 40 for the page/frame scans (LIMIT_MS 150 at 5 MiB) and 200 for boundSvg (1 s). An input over its limit is timed up to 4 more times, each with a fresh
// calibration, and fails only if every time is over. FV_SCAN_SIZE shrinks the input for a quick look (LIMIT_MS shrinks with it).
import { appendFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { facesFor } from "./svgFaces";
import { svgNote } from "./svgNote";
import { unsupportedCss, cssParts } from "./svgCss";
import { hasUnshownCharacter, otherFamilies } from "./svgText";
import { undrawnReasons } from "./svgWords";
import { unescapeXml } from "@kaigilb/gilbplatformcode-svg-xml-kit";
import { boundSvg } from "@kaigilb/gilbplatformcode-svg-bound";
import { dropRequiredFeatures } from "./svgRequiredFeatures";

const SIZE = Number(process.env.FV_SCAN_SIZE ?? 5 * 1024 * 1024);
const SCALE = SIZE / (5 * 1024 * 1024);
const LIMIT_MS = 150 * SCALE + 10;
const BOUND_LIMIT_MS = 1000 * SCALE + 10;
const SCAN_FACTOR = 40;
const BOUND_FACTOR = 200;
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

type Fn = [string, (s: string) => unknown];
const FUNCTIONS: Fn[] = [
  ["svgNote", (s) => svgNote(s)],
  ["facesFor", (s) => facesFor(new TextEncoder().encode(s))],
  ["unsupportedCss", (s) => unsupportedCss(s)],
  ["cssParts", (s) => cssParts(s)],
  ["hasUnshownCharacter", (s) => hasUnshownCharacter(s)],
  ["otherFamilies", (s) => otherFamilies(s)],
  ["undrawnReasons", (s) => undrawnReasons(s)],
  ["unescapeXml", (s) => unescapeXml(s)],
];

describe("scans on the page and frame threads are linear (150 ms or 40 x calibration at 5 MiB)", () => {
  const rows = inputs;
  for (const [name, fn] of FUNCTIONS.filter(([n]) => !process.env.FV_SCAN_ONLY || n === process.env.FV_SCAN_ONLY)) {
    it(`${name}: no worst input takes over the limit`, async () => {
      const { slow, all } = await slowRows(fn, rows, LIMIT_MS, SCAN_FACTOR);
      // FV_SCAN_REPORT=<file> appends the five slowest inputs of each function to that file, to show how near the limit they are.
      if (process.env.FV_SCAN_REPORT) appendFileSync(process.env.FV_SCAN_REPORT, `${name} (${all.length} inputs) slowest:\n${all.sort().reverse().slice(0, 5).join("\n")}\n`);
      expect(slow).toEqual([]);
    }, 1_800_000);
  }
});

// The worker's scans (the bounds: entities, pictures inside, nesting) run under the 5 s limit of the frame's worker, off the page and the frame: a slow one only
// gives "too long". They are timed on the same inputs and must stay under 1 s.
describe("the worker's bounds scan stays under 1 s or 200 x calibration on the same inputs", () => {
  it("boundSvg", async () => {
    const { slow, all } = await slowRows((s) => boundSvg(new TextEncoder().encode(s)), inputs, BOUND_LIMIT_MS, BOUND_FACTOR);
    if (process.env.FV_SCAN_REPORT) appendFileSync(process.env.FV_SCAN_REPORT, `boundSvg (${all.length} inputs) slowest:\n${all.sort().reverse().slice(0, 5).join("\n")}\n`);
    expect(slow).toEqual([]);
  }, 3_600_000);
});

// The worker also runs dropRequiredFeatures (draw.io's `requiredFeatures`) on every file that holds the word. It gets the shared heads with its own units,
// and its own heads with every unit: a start tag that is never closed, one that is, a comment or CDATA around one, and a flood of rewritten tags (the MAX_TAGS cap).
const REQ_HEADS: [string, string][] = [
  ['<svg><g requiredFeatures="x"', ""],
  ['<svg><g requiredFeatures="x" a="', ""],
];
const REQ_UNITS = ['<a requiredFeatures="x" ', "<a b=\"<a b=", "requiredFeatures", "<a requiredFeatures='x'>", '<!--<a requiredFeatures="x">', '<g requiredFeatures="x"/>'];
function* requiredInputs(): Generator<[string, string]> {
  const seen = new Set<string>();
  for (const [heads, units] of [[[...HEADS, ...REQ_HEADS], REQ_UNITS], [REQ_HEADS, UNITS]] as [[string, string][], string[]][]) {
    for (const [head, tail] of heads) {
      for (const unit of units) {
        const label = `${JSON.stringify(head)} + ${JSON.stringify(unit)} x + ${JSON.stringify(tail)}`;
        if (seen.has(label)) continue;
        seen.add(label);
        yield [label, head + rep(unit, SIZE - head.length - tail.length) + tail];
      }
    }
  }
}
describe("dropRequiredFeatures (the worker, before the drawing) stays under 1 s or 200 x calibration", () => {
  it("dropRequiredFeatures", async () => {
    const { slow, all } = await slowRows((s) => dropRequiredFeatures(new TextEncoder().encode(s)), requiredInputs, BOUND_LIMIT_MS, BOUND_FACTOR);
    if (process.env.FV_SCAN_REPORT) appendFileSync(process.env.FV_SCAN_REPORT, `dropRequiredFeatures (${all.length} inputs) slowest:\n${all.sort().reverse().slice(0, 5).join("\n")}\n`);
    expect(slow).toEqual([]);
  }, 3_600_000);
});

// Proof that the check still catches a quadratic scan: for each "<" it looks ahead and back over the text. On 256 KiB of "<" (1 MiB took 57 s alone) a quadratic pass is still far over 40 x calibration.
describe("the check reports a quadratic scan as slow", () => {
  it("quadratic scan on 256 KiB", async () => {
    const quadratic = (s: string): number => {
      let n = 0;
      for (let i = 0; i < s.length; i++) if (s[i] === "<") n += s.indexOf(">", i) + s.slice(0, i).lastIndexOf("<");
      return n;
    };
    const size = 256 * 1024;
    const { slow } = await slowRows(quadratic, () => [["256 KiB of <", "<".repeat(size)] as [string, string]], 150 * (size / (5 * 1024 * 1024)) + 10, SCAN_FACTOR);
    expect(slow.length).toBe(1);
  }, 1_800_000);
});
