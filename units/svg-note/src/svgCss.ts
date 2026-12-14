// The CSS in an SVG that resvg 2.6.2 does NOT apply (measured one small file each; a browser does apply every one of these).
// A file that uses any of them is drawn without it, so the viewer says so (svgNote.ts). Pure; reads `<style>` text and `style` attributes, never anything else.
//
// Measured NOT applied: geometry set from CSS (x, y, cx, cy, r, rx, ry, width, height, d, x1..y2); `transform` with a unit (`px`, `deg`, `%`) or a function that
// is not in the SVG attribute grammar (translateX, scaleX, rotateZ ...), and transform-origin / transform-box; the `font` shorthand; var() and calc();
// @media and @supports (the whole block is dropped: a black circle was drawn); @import (nothing is fetched); @keyframes;
// selectors :nth-child, :nth-of-type, :nth-last-*, :not, :is, :where, :has, :last-child, :first-of-type and more, ::pseudo-elements, ^= $= *= and `i` in
// attribute selectors, and the `~` combinator. A rule whose selector list holds one of those is dropped WHOLE (resvg drops the other selectors too).
// Measured applied (not listed): :first-child, [a], [a=b], [a~=b], [a|=b], `>`, `+`, descendant, #id, .class, !important, rules after an @media block, and
// :hover / :focus / :active / :visited (a browser at rest does not apply those either).

const GEOMETRY = new Set(["x", "y", "cx", "cy", "r", "rx", "ry", "width", "height", "d", "x1", "y1", "x2", "y2"]);
const AT_RULES = new Set(["media", "supports", "import", "keyframes"]);
/** Pseudo-classes that resvg applies as a browser does at rest. */
const PSEUDO_OK = new Set(["first-child", "hover", "focus", "active", "visited"]);
/** The characters `\s` matches, by code (a character at a time is far cheaper than a regular expression per character). */
const isWs = (c: number): boolean =>
  c === 32 || (c >= 9 && c <= 13) || c === 160 || c === 0x1680 || (c >= 0x2000 && c <= 0x200a) || c === 0x2028 || c === 0x2029 || c === 0x202f || c === 0x205f || c === 0x3000 || c === 0xfeff;
const isSpaceChar = (ch: string | undefined): boolean => ch !== undefined && isWs(ch.charCodeAt(0));
/** A character a transform's numbers are made of: a digit, a sign, a point, `e`, `E`, a comma or white space. */
const isNumberChar = (c: number): boolean => (c >= 48 && c <= 57) || c === 45 || c === 43 || c === 46 || c === 101 || c === 69 || c === 44 || isWs(c);
const TRANSFORM_FUNCTIONS = ["matrix", "translate", "scale", "rotate", "skewX", "skewY"];

const skipWs = (value: string, from: number): number => {
  let i = from;
  while (isSpaceChar(value[i])) i++;
  return i;
};

/** The index after one SVG transform function with plain numbers at `from` (`rotate( 45 )`), or -1. */
function transformCallEnd(value: string, from: number): number {
  const name = TRANSFORM_FUNCTIONS.find((n) => value.startsWith(n, from));
  if (!name) return -1;
  let i = skipWs(value, from + name.length);
  if (value[i] !== "(") return -1;
  i++;
  while (i < value.length && isNumberChar(value.charCodeAt(i))) i++;
  return value[i] === ")" ? i + 1 : -1;
}

/** The only transform values resvg reads: SVG's own functions with plain numbers (`rotate(45) translate(1, 2)`). One pass, no backtracking. */
export function isSvgTransform(value: string): boolean {
  let i = 0;
  let count = 0;
  while (i < value.length) {
    const end = transformCallEnd(value, i);
    if (end < 0) return false;
    i = skipWs(value, end);
    if (value[i] === ",") i++;
    i = skipWs(value, i);
    count++;
  }
  return count > 0;
}

/** `font: 12px sans-serif`: nothing but the size resvg uses anyway (12 px) and a family: drawn the same whether it is applied or not. One pass. */
export function isDefaultFont(value: string): boolean {
  if (value.slice(0, 4).toLowerCase() !== "12px") return false;
  let i = 4;
  if (value[i] === "/") {
    i++;
    const from = i;
    while (i < value.length && !isSpaceChar(value[i]) && value[i] !== ",") i++;
    if (i === from) return false;
  }
  if (!isSpaceChar(value[i])) return false;
  return !/\d/.test(value.slice(i + 1));
}
/** The CSS read for the note, in all (style sheets and style attributes): more is left unread, so a file of nothing but style costs the same as one that has 2 MiB of it. */
const MAX_CSS_CHARS = 2 * 1024 * 1024;

export type Parts = { selectors: string[]; atRules: string[]; decls: string[] };

const stripComments = (css: string): string => {
  let out = "";
  let at = 0;
  for (;;) {
    const open = css.indexOf("/*", at);
    if (open < 0) return out + css.slice(at);
    out += css.slice(at, open);
    const close = css.indexOf("*/", open + 2);
    if (close < 0) return out;
    at = close + 2;
  }
};

/** The characters splitSheet stops at; everything between two of them is taken whole (a slice, not a character at a time). */
const isSheetStop = (c: number): boolean => c === 34 || c === 39 || c === 59 || c === 123 || c === 125;
const atRuleName = (prelude: string): string => /^@([\w-]+)/.exec(prelude)?.[1]?.toLowerCase() ?? "";

/** True when every declaration of the block is a custom property (`--name: value`), or the block is empty. */
const onlyCustomProperties = (block: string): boolean => block.split(";").every((d) => d.trim() === "" || d.trim().startsWith("--"));

/** Splits one sheet into selectors, at-rule names and declaration blocks (nested blocks are folded into their at-rule's). */
class SheetSplitter {
  private depth = 0;
  private pre = "";
  private cur = "";
  private skip = false;
  // Where this rule's selector stands in `into.selectors` (-1 for an at-rule): a rule that sets only custom properties changes no pixel, so its selector is taken back out.
  private selectorAt = -1;
  // Whether the first character of `pre` that is not white space is `@` (an at-rule): kept as it is read, so a `;` never asks for a trim of all of `pre`.
  private atRule = false;
  private preSeen = false;

  private readonly into: Parts;

  constructor(into: Parts) {
    this.into = into;
  }

  run(css: string): void {
    let i = 0;
    while (i < css.length) {
      let at = i;
      while (at < css.length && !isSheetStop(css.charCodeAt(at))) at++;
      this.text(css.slice(i, at));
      if (at >= css.length) break;
      i = this.stop(css, at);
    }
  }

  /** Text that is part of the prelude (at the top) or of the block being read. */
  private text(piece: string): void {
    if (piece === "") return;
    if (this.depth > 0) {
      this.cur += piece;
      return;
    }
    this.pre += piece;
    if (this.preSeen) return;
    let first = 0;
    while (first < piece.length && isWs(piece.charCodeAt(first))) first++;
    if (first < piece.length) {
      this.preSeen = true;
      this.atRule = piece[first] === "@";
    }
  }

  private prelude(): string {
    const p = this.pre.trim();
    this.pre = "";
    this.atRule = false;
    this.preSeen = false;
    return p;
  }

  /** Handles the stop character at `at`; the index to go on from. */
  private stop(css: string, at: number): number {
    const c = css[at]!;
    if (c === '"' || c === "'") {
      const e = css.indexOf(c, at + 1);
      const end = e < 0 ? css.length : e + 1;
      this.text(css.slice(at, end));
      return end;
    }
    if (c === "{") this.open();
    else if (c === "}") this.close();
    else if (this.depth > 0) this.cur += c;
    else if (this.atRule) this.into.atRules.push(atRuleName(this.prelude()));
    else this.text(c);
    return at + 1;
  }

  private open(): void {
    if (this.depth === 0) {
      const p = this.prelude();
      this.selectorAt = -1;
      if (p.startsWith("@")) this.into.atRules.push(atRuleName(p));
      else this.selectorAt = this.into.selectors.push(p) - 1;
      // An @font-face block declares a face (its font-family is a name given, not text drawn in it).
      this.skip = /^@font-face\b/i.test(p);
      this.cur = "";
    } else this.cur += "{";
    this.depth++;
  }

  /** A `}` with no block open is stray: it closes nothing and adds nothing (it used to push the last block again for each one). */
  private close(): void {
    if (this.depth === 0) return;
    this.depth--;
    if (this.depth > 0) {
      this.cur += "}";
      return;
    }
    if (!this.skip) this.into.decls.push(this.cur);
    // Measured (resvg 2.6.2): `:root{--x:1}` draws the same pixels as no rule at all; a `--name` is only read where `var()` names it, and that is its own reason.
    if (this.selectorAt >= 0 && onlyCustomProperties(this.cur)) this.into.selectors[this.selectorAt] = "";
    this.selectorAt = -1;
    this.cur = "";
  }
}

const splitSheet = (css: string, into: Parts): void => new SheetSplitter(into).run(css);

/** Where the root `<svg ...>` tag starts and ends (the first one; its length is bounded). */
function rootTag(text: string): { start: number; end: number } {
  const open = /<(?:[A-Za-z][\w.-]*:)?svg[\s>]/i.exec(text);
  if (!open) return { start: 0, end: 0 };
  const gt = text.indexOf(">", open.index);
  return { start: open.index, end: gt < 0 ? Math.min(text.length, open.index + 65536) : gt };
}

/** Every `<style>` sheet of the text into `parts`; the characters read. */
function styleSheets(text: string, parts: Parts): number {
  let used = 0;
  let rest = text;
  for (let open = /<style[\s>]/i.exec(rest); open && used < MAX_CSS_CHARS; open = /<style[\s>]/i.exec(rest)) {
    const gt = rest.indexOf(">", open.index);
    if (gt < 0) break;
    const after = rest.slice(gt + 1);
    const close = /<\/style/i.exec(after);
    const whole = close ? after.slice(0, close.index) : after;
    const body = whole.length > MAX_CSS_CHARS - used ? whole.slice(0, MAX_CSS_CHARS - used) : whole;
    const sheet = stripComments(body.replace(/<!\[CDATA\[|\]\]>/g, ""));
    used += sheet.length;
    splitSheet(sheet, parts);
    rest = close ? after.slice(close.index + 7) : "";
  }
  return used;
}

/** At most this many foreignObject elements are told apart (past that, a `style` is read as it always was). */
const MAX_FOREIGN_RANGES = 2000;
const FOREIGN_OPEN = /<(?:[A-Za-z][\w.-]*:)?foreignObject(?=[\s/>])/gi;

/** [start, end) of each foreignObject element, in order. resvg draws none of them, so the HTML inside (its `style` attributes: width, height, display) changes no pixel it draws. */
function foreignRanges(text: string): [number, number][] {
  const out: [number, number][] = [];
  if (!/foreignObject/i.test(text)) return out;
  FOREIGN_OPEN.lastIndex = 0;
  for (let m = FOREIGN_OPEN.exec(text); m && out.length < MAX_FOREIGN_RANGES; m = FOREIGN_OPEN.exec(text)) {
    const close = /<\/(?:[A-Za-z][\w.-]*:)?foreignObject\s*>/i.exec(text.slice(m.index));
    const end = close ? m.index + close.index + close[0].length : text.length;
    out.push([m.index, end]);
    FOREIGN_OPEN.lastIndex = Math.max(FOREIGN_OPEN.lastIndex, end);
  }
  return out;
}

/** Every `style` attribute of the text into `parts`, up to what is left of the budget. */
function styleAttributes(text: string, parts: Parts, usedBefore: number): void {
  let used = usedBefore;
  const root = rootTag(text);
  const foreign = foreignRanges(text);
  let f = 0;
  for (const m of text.matchAll(/\sstyle\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) {
    while (f < foreign.length && foreign[f]![1] <= m.index) f++;
    if (f < foreign.length && foreign[f]![0] <= m.index) continue;
    const value = m[1] ?? m[2] ?? "";
    used += value.length;
    if (used > MAX_CSS_CHARS) break;
    // On the root <svg>, width and height are the CSS box (`max-width:100%; height:auto`), not a shape: the viewer fits the picture itself.
    parts.decls.push(m.index >= root.start && m.index < root.end ? value.replace(/(?:^|;)\s*(?:width|height)\s*:[^;]*/gi, "") : value);
  }
}

/** Every `<style>` sheet and `style` attribute of the text. */
export function cssParts(text: string): Parts {
  const parts: Parts = { selectors: [], atRules: [], decls: [] };
  styleAttributes(text, parts, styleSheets(text, parts));
  return parts;
}

/** What one `name: value` declaration says the viewer does not apply: its reason (for the font and transform lines), or null. */
function declReason(name: string, raw: string): string | null {
  if (name === "transform-origin" || name === "transform-box") return "CSS transform-origin";
  if (name !== "font" && name !== "transform") return null;
  const value = raw.replace(/!important\s*$/i, "").trim();
  if (name === "font") return isDefaultFont(value) ? null : "CSS font shorthand";
  return value === "none" || isSvgTransform(value) ? null : "CSS transform with units";
}

/** The reasons found in the declarations: `name: value` pairs. */
function declReasons(decls: string[]): Set<string> {
  const out = new Set<string>();
  const geometry = new Set<string>();
  // One string for all blocks (`;` ends a declaration as a block's end does): one scan, not one per block.
  for (const m of decls.join(";").matchAll(/(?:^|;)\s*([\w-]+)\s*:\s*([^;]*)/g)) {
    const name = m[1]!.toLowerCase();
    const raw = m[2]!;
    const reason = GEOMETRY.has(name) ? null : declReason(name, raw);
    if (GEOMETRY.has(name)) geometry.add(name);
    else if (reason) out.add(reason);
    if (raw.includes("(") && /\bvar\s*\(/i.test(raw)) out.add("CSS var()");
    if (raw.includes("(") && /\bcalc\s*\(/i.test(raw)) out.add("CSS calc()");
  }
  if (geometry.size > 0) out.add(`CSS ${[...geometry].join(", ")}`);
  return out;
}

/** The selector without its `[...]` groups. A `[` with no `]` after it is kept (a regular expression would search to the end from each such `[`). */
function withoutBrackets(sel: string): string {
  let out = "";
  let at = 0;
  for (;;) {
    const open = sel.indexOf("[", at);
    if (open < 0) return out + sel.slice(at);
    const close = sel.indexOf("]", open + 1);
    if (close < 0) return out + sel.slice(at);
    out += sel.slice(at, open);
    at = close + 1;
  }
}

/** True when a `[ ... ^= ... ]`, `$=` or `*=` stands in an open bracket group (the group need not be closed), or a group ends in the `i` flag: `[a=b i]`. One pass. */
function hasAttributeOperator(sel: string): boolean {
  let open = false;
  let groupFrom = 0;
  for (let k = 0; k < sel.length; k++) {
    const c = sel[k]!;
    if (c === "[") {
      if (!open) groupFrom = k + 1;
      open = true;
    } else if (c === "]") {
      if (open && endsWithCaseFlag(sel.slice(groupFrom, k))) return true;
      open = false;
    } else if (open && (c === "^" || c === "$" || c === "*") && sel[k + 1] === "=") return true;
  }
  return false;
}

/** True when the inside of a bracket group is `... = value i`: an `=`, then a value, white space and the flag `i` at the end. */
function endsWithCaseFlag(inside: string): boolean {
  const body = inside.trimEnd();
  if (body.length < 3 || (body.at(-1) !== "i" && body.at(-1) !== "I") || !isSpaceChar(body.at(-2))) return false;
  const beforeFlag = body.slice(0, -1).trimEnd();
  let from = beforeFlag.length;
  while (from > 0 && !isSpaceChar(beforeFlag[from - 1])) from--;
  const run = beforeFlag.slice(from);
  // The value is the run before the flag (or its end, after an `=` inside the run), and the `=` may stand right before the run.
  return (run.indexOf("=") >= 0 && run.indexOf("=") < run.length - 1) || beforeFlag.slice(0, from).trimEnd().endsWith("=");
}

/** The reasons found in one selector list. */
function selectorReasons(selectors: string[]): Set<string> {
  const out = new Set<string>();
  for (const raw of selectors) {
    const sel = raw.replace(/"[^"]*"|'[^']*'/g, '""');
    if (sel.includes("::")) out.add("CSS ::pseudo-element");
    const plain = withoutBrackets(sel);
    for (const m of plain.matchAll(/(?<!:):([a-zA-Z-]+)/g)) if (!PSEUDO_OK.has(m[1]!.toLowerCase())) out.add(`CSS :${m[1]!.toLowerCase()}`);
    if (hasAttributeOperator(sel)) out.add("CSS attribute selector (^= $= *=)");
    if (plain.includes("~")) out.add("CSS ~ selector");
  }
  return out;
}

/** Short words for each kind of CSS the text uses that the viewer does not apply (empty when none). */
export function unsupportedCss(text: string, sheet?: Parts): string[] {
  if (!/<style|\sstyle\s*=|\sfont\s*=/i.test(text)) return [];
  const parts = sheet ?? cssParts(text);
  const out = new Set<string>([...declReasons(parts.decls), ...selectorReasons(parts.selectors)]);
  for (const a of parts.atRules) if (AT_RULES.has(a)) out.add(`CSS @${a}`);
  if (/\sfont\s*=\s*["']/i.test(text)) out.add("font shorthand");
  return [...out];
}
