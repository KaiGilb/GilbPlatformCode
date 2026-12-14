// What the viewer cannot draw of an SVG's TEXT: resvg has only our Liberation Sans faces (no system fonts, no Serif or Mono face), so
//  - text whose font-family names no sans family is drawn in Liberation Sans: "Some text is shown in another font."
//  - a character that Liberation Sans Regular has no glyph for (CJK, emoji and so on) is drawn as a box or not at all: "Some parts of this picture are not shown."
// Pure; reads the text of `<text>` elements and the `font-family` of attributes and CSS.
import { LIBERATION_RANGES } from "./liberationCoverage";
import { unescapeXml } from "@kaigilb/gilbplatformcode-svg-xml-kit";
import { cssParts, type Parts } from "./svgCss";

/** Family names that count as sans (what the font of the viewer stands in for); a list with one of them, or no list at all, is sans. */
const SANS = new Set(["sans-serif", "arial", "helvetica", "liberation sans", "arimo", "system-ui"]);
/** CSS words that name no family. */
/** A PostScript or style variant of a sans name: Helvetica-Bold, Helvetica Neue, ArialMT, Arial Narrow. */
const SANS_VARIANT = /^(?:helvetica|arial|liberation sans|arimo)(?:[\s-].*|mt.*)$/;
const NEUTRAL = new Set(["inherit", "initial", "unset", "revert", "default", ""]);
const HAS_TEXT = /<(?:[A-Za-z][\w.-]*:)?(?:text|textPath|tspan)(?=[\s/>])/i;

const covered = ((): ((cp: number) => boolean) => {
  const starts: number[] = [];
  const ends: number[] = [];
  let at = 0;
  for (let i = 0; i < LIBERATION_RANGES.length; i += 2) {
    at += LIBERATION_RANGES[i]!;
    starts.push(at);
    at += LIBERATION_RANGES[i + 1]!;
    ends.push(at - 1);
  }
  return (cp) => {
    let lo = 0;
    let hi = starts.length - 1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (cp < starts[mid]!) hi = mid - 1;
      else if (cp > ends[mid]!) lo = mid + 1;
      else return true;
    }
    return false;
  };
})();

/** True when Liberation Sans Regular has a glyph for the character. */
export const hasGlyph = (cp: number): boolean => covered(cp);

const isTrim = (c: number): boolean => c === 34 || c === 39 || /\s/.test(String.fromCharCode(c));

/** One list entry without the quotes and white space at both ends (a loop at each end: `["'\\s]+$` searched from every position of a run). */
function trimmed(entry: string): string {
  let from = 0;
  let to = entry.length;
  while (from < to && isTrim(entry.charCodeAt(from))) from++;
  while (to > from && isTrim(entry.charCodeAt(to - 1))) to--;
  return entry.slice(from, to).toLowerCase();
}

/** No real `font-family` list is longer than this many characters, and no file names more than MAX_DECLARATIONS of them that count (bounded work). */
const MAX_LIST_CHARS = 1000;
const MAX_DECLARATIONS = 5000;

/** The family names of one `font-family` value (quotes taken off, lower case). */
const familiesOf = (value: string): string[] => value.slice(0, MAX_LIST_CHARS).split(",").map(trimmed);

/** One family list from the text after `font-family:` in CSS (quoted names whole, the list ends at `;`, `}` or `<`). */
const CSS_FAMILY = /font-family\s*:\s*((?:"[^"]*"|'[^']*'|[^;}<>"']){0,300})/gi;

const isWordChar = (c: number): boolean => (c >= 48 && c <= 57) || (c >= 65 && c <= 90) || (c >= 97 && c <= 122) || c === 95;
/** A character of a size such as `12px`, `1.2em`, `80%`: `[\w%.]`. */
const isSizeChar = (c: number): boolean => isWordChar(c) || c === 37 || c === 46;
const isDigit = (c: number): boolean => c >= 48 && c <= 57;

/** The run of size characters that starts at `from`: where it ends, and where its first digit is (-1 when it has none). */
function sizeRun(v: string, from: number): { end: number; digit: number } {
  let end = from;
  let digit = -1;
  while (end < v.length && isSizeChar(v.charCodeAt(end))) {
    if (digit < 0 && isDigit(v.charCodeAt(end))) digit = end;
    end++;
  }
  return { end, digit };
}

/** The index after the line height (`/1.2`) that may follow a size at `at`, or -1 when a `/` has none; `at` itself when there is no `/`. */
function lineHeightEnd(v: string, at: number): number {
  if (v[at] !== "/") return at;
  let k = at + 1;
  while (k < v.length && (isWordChar(v.charCodeAt(k)) || v[k] === "." || v[k] === "%")) k++;
  return k === at + 1 ? -1 : k;
}

/** The family part after the first size (`bold 12px/1.2 Helvetica, Arial` gives `Helvetica, Arial`), or null: a size is a run of word characters with a digit in it, then `/` and a line height, then white space and something more. One pass. */
function afterSize(value: string): string | null {
  const v = value.replace(/[\r\n\u2028\u2029]/g, " ");
  for (let i = 0; i < v.length; ) {
    if (!isSizeChar(v.charCodeAt(i))) {
      i++;
      continue;
    }
    // A run of size characters: the size starts at its first digit, and the run ends where the size ends.
    const run = sizeRun(v, i);
    i = run.end;
    const j = run.digit < 0 ? -1 : lineHeightEnd(v, run.end);
    if (j < 0 || !/\s/.test(v[j] ?? "")) continue;
    const rest = v.slice(j).replace(/^\s+/, "");
    return rest.length > 0 ? rest : null;
  }
  return null;
}

/** The family list of a `font:` shorthand, from the text after the colon: the first size, then the family (`(?<![\w-])font\s*:`: the caller found that). */
function shorthandAfter(afterColon: string): string[][] {
  const head = afterColon.slice(0, 400);
  const stop = head.search(/[;}<>]/);
  const rest = afterSize(stop < 0 ? head : head.slice(0, stop));
  return rest ? [familiesOf(rest)] : [];
}

/** The names in the text's `font-family` lists (attribute, CSS declaration) and the family part of a `font:` shorthand. At most MAX_DECLARATIONS of each kind are read. */
function familyLists(text: string, sheet?: Parts): string[][] {
  const lists: string[][] = [];
  let n = 0;
  for (const m of text.matchAll(/font-family\s*=\s*(?:"([^"]*)"|'([^']*)')/gi)) {
    lists.push(familiesOf(m[1] ?? m[2] ?? ""));
    if (++n >= MAX_DECLARATIONS) break;
  }
  n = 0;
  for (const m of text.matchAll(/(?<![\w-])font\s*=\s*(?:"([^"]*)"|'([^']*)')/gi)) {
    lists.push(...shorthand(m[1] ?? m[2] ?? ""));
    if (++n >= MAX_DECLARATIONS) break;
  }
  n = 0;
  // One string for all blocks (a `}` ends a block, as it ends a family list): one scan, not one per block.
  const css = (sheet ?? cssParts(text)).decls.join("}");
  for (const m of css.matchAll(CSS_FAMILY)) {
    lists.push(familiesOf(m[1]!));
    if (++n >= MAX_DECLARATIONS) return lists;
  }
  n = 0;
  for (const m of css.matchAll(/(?<![\w-])font\s*:\s*/gi)) {
    lists.push(...shorthandAfter(css.slice(m.index + m[0].length, m.index + m[0].length + 400)));
    if (++n >= MAX_DECLARATIONS) return lists;
  }
  return lists;
}

/** The family list of a font shorthand value (`bold 12px/1.2 Helvetica, Arial`): what follows the size. */
function shorthand(value: string): string[][] {
  const rest = afterSize(value.slice(0, 400));
  return rest ? [familiesOf(rest)] : [];
}

/** The other families the text names: those of lists with no sans entry (in the order met, once each, at most MAX_NAMED of them). */
const MAX_NAMED = 16;
export function otherFamilies(text: string, sheet?: Parts): string[] {
  const out: string[] = [];
  for (const list of familyLists(text, sheet)) {
    const named = list.filter((f) => !NEUTRAL.has(f));
    if (named.length === 0 || named.some((f) => SANS.has(f) || SANS_VARIANT.test(f))) continue;
    const first = named[0]!;
    if (!out.includes(first)) out.push(first);
    if (out.length >= MAX_NAMED) break;
  }
  return out;
}

/** The text without its tags. A `<` that is never closed drops the rest (a regular expression would search to the end from every `<`). */
function stripTags(s: string): string {
  let out = "";
  let i = 0;
  for (;;) {
    const lt = s.indexOf("<", i);
    if (lt < 0) return out + s.slice(i);
    out += s.slice(i, lt);
    const gt = s.indexOf(">", lt);
    if (gt < 0) return out;
    i = gt + 1;
  }
}

/** The text inside `<text>` elements (tags taken out, character references turned into characters). */
function textContents(text: string): string {
  let out = "";
  let at = 0;
  for (;;) {
    const open = /<(?:[A-Za-z][\w.-]*:)?text[\s>]/i.exec(text.slice(at));
    if (!open) return out;
    const start = at + open.index;
    const gt = text.indexOf(">", start);
    if (gt < 0) return out;
    const close = /<\/(?:[A-Za-z][\w.-]*:)?text\s*>/i.exec(text.slice(gt));
    const end = close ? gt + close.index : text.length;
    out += " " + stripTags(text.slice(gt + 1, end).replace(/<!\[CDATA\[|\]\]>/g, ""));
    at = close ? end + close[0].length : text.length;
  }
}

/** True when some `<text>` holds a character Liberation Sans Regular has no glyph for. */
export function hasUnshownCharacter(text: string): boolean {
  if (!HAS_TEXT.test(text)) return false;
  const chars = unescapeXml(textContents(text));
  for (let i = 0; i < chars.length; i++) {
    const unit = chars.charCodeAt(i);
    // Printable ASCII is always covered (a test holds that): no search for the commonest characters.
    if (unit > 0x20 && unit < 0x7f) continue;
    const cp = chars.codePointAt(i)!;
    if (cp > 0xffff) i++;
    // White space, control characters, joiners and variation selectors draw nothing of their own.
    if (cp <= 0x20 || (cp >= 0x7f && cp <= 0xa0) || cp === 0x200d || (cp >= 0xfe00 && cp <= 0xfe0f) || (cp >= 0x200b && cp <= 0x200f)) continue;
    if (!covered(cp)) return true;
  }
  return false;
}

/** True when the text has any text at all. */
export const hasText = (text: string): boolean => HAS_TEXT.test(text);
