// Which Liberation Sans faces an SVG's text needs, from a cheap look at its text. The sealed frame asks the app for these files only, so a
// picture with no text fetches no font, and one with plain text fetches Regular only. A face this look misses is drawn in Regular by resvg: a miss is
// cosmetic, never a failure. Pure.
export const FACE_FILES = {
  Regular: "LiberationSans-Regular.ttf",
  Bold: "LiberationSans-Bold.ttf",
  Italic: "LiberationSans-Italic.ttf",
  BoldItalic: "LiberationSans-BoldItalic.ttf",
} as const;

/** All four, in the order the renderer is given them. */
export const ALL_FACES: string[] = Object.values(FACE_FILES);

// `<text`, `<textPath` or `<tspan` (with or without a namespace prefix).
const HAS_TEXT = /<(?:[A-Za-z][\w.-]*:)?(?:text|textPath|tspan)(?=[\s/>])/i;
// What hides text from a plain look: a picture inside (an SVG in a data: address, or a gzip's), or an entity that holds markup.
const NESTED = /(?<![A-Za-z])data:\s*(?!image\/(?:png|jpe?g|gif|webp)\b)/i;

// Every scan below is linear in the text: this runs in the sealed frame's thread, where a slow scan is a frozen page. No regular
// expression with a lazy or nested quantifier; `indexOf` and one pass over fixed-length windows instead.
const isWord = (c: number): boolean => (c >= 48 && c <= 57) || (c >= 97 && c <= 122) || (c >= 65 && c <= 90) || c === 95;
const isSpace = (c: number): boolean => c === 32 || (c >= 9 && c <= 13);
const isQuote = (c: number): boolean => c === 34 || c === 39;
/** The window of the `font` shorthand: this many characters after the colon at most. */
const SHORT_WINDOW = 200;
/** The longest entity name looked at (XML names are short; a longer one is not read as an entity). */
const MAX_ENTITY_NAME = 256;

/** The position after white space from `i`. */
function skipSpace(t: string, i: number): number {
  while (i < t.length && isSpace(t.charCodeAt(i))) i++;
  return i;
}

/** True when `word` stands at `i` of the lower-case text and is not followed by a character that continues it (a letter, digit, `_`, `.` or `-`). */
function wordAt(t: string, i: number, word: string): boolean {
  if (!t.startsWith(word, i)) return false;
  const next = t.charCodeAt(i + word.length);
  return !(isWord(next) || next === 46 || next === 45);
}

/** True when a weight value (bold, bolder, 600 to 900) stands at `i`. */
function weightAt(t: string, i: number): boolean {
  const c = t.charCodeAt(i);
  if (c === 98) return wordAt(t, i, "bold") || wordAt(t, i, "bolder");
  return c >= 54 && c <= 57 && wordAt(t, i, `${t[i]}00`);
}

const isItalicAt = (t: string, i: number): boolean => wordAt(t, i, "italic") || wordAt(t, i, "oblique");
/** A character that ends the `font` shorthand's window: `;`, a quote, `{` or `}`. */
const isWindowStop = (c: number): boolean => c === 59 || c === 34 || c === 39 || c === 123 || c === 125;

/** From just after a name (`font-weight`, `font-style`, `font`): the index of its value after `\s*[:=]\s*["']?`, or -1 when there is no `:` or `=`. */
function valueAfterName(t: string, from: number, spaceAfterQuote: boolean): number {
  const i = skipSpace(t, from);
  const sign = t.charCodeAt(i);
  if (sign !== 58 && sign !== 61) return -1;
  const v = skipSpace(t, i + 1);
  if (!isQuote(t.charCodeAt(v))) return v;
  return spaceAfterQuote ? skipSpace(t, v + 1) : v + 1;
}

/** True when the value of `font-weight` or `font-style` that starts after the name (at `from`) passes `isWanted`. */
function namedValueIs(t: string, from: number, isWanted: (t: string, i: number) => boolean): boolean {
  const v = valueAfterName(t, from, true);
  return v >= 0 && isWanted(t, v);
}

/** The `font` shorthand's windows (200 characters after the colon, ending at a stop), read once each even when `font` repeats inside one. */
class ShorthandScan {
  bold = false;
  italic = false;
  /** What lies before this has been read; `stopped` is where a stop ended the last window. */
  private scanned = 0;
  private stopped = -1;

  read(t: string, from: number): void {
    if (from < 0 || from <= this.stopped) return;
    const end = Math.min(t.length, from + SHORT_WINDOW);
    for (let p = Math.max(from, this.scanned); p < end; p++) {
      if (isWindowStop(t.charCodeAt(p))) {
        this.stopped = p;
        break;
      }
      this.word(t, p);
    }
    this.scanned = Math.max(this.scanned, this.stopped >= from ? this.stopped : end);
  }

  /** A weight or style word at `p`. A weight word is not the tail of a longer word, a number or a name (`.` and `-` too); an italic word may follow a `.`. */
  private word(t: string, p: number): void {
    const prev = p > 0 ? t.charCodeAt(p - 1) : 0;
    if (isWord(prev) || prev === 45) return;
    if (prev !== 46 && weightAt(t, p)) this.bold = true;
    else if (isItalicAt(t, p)) this.italic = true;
  }
}

/** True when the `font` at `at` starts a name (not the tail of `x-font` or `myfont`): the shorthand's. */
const startsName = (t: string, at: number): boolean => !isWord(t.charCodeAt(at - 1)) && t.charCodeAt(at - 1) !== 45;

/** The weight and style the text asks for, from its lower-case copy: `font-weight`, `font-style` and the `font` shorthand. One pass; each character is read a bounded number of times. */
function boldAndItalic(t: string): { bold: boolean; italic: boolean } {
  const short = new ShorthandScan();
  let bold = false;
  let italic = false;
  const found = () => ({ bold: bold || short.bold, italic: italic || short.italic });
  for (let at = t.indexOf("font"); at >= 0 && !(found().bold && found().italic); at = t.indexOf("font", at + 4)) {
    const after = at + 4;
    if (t.startsWith("-weight", after)) bold = bold || namedValueIs(t, after + 7, weightAt);
    else if (t.startsWith("-style", after)) italic = italic || namedValueIs(t, after + 6, isItalicAt);
    else if (startsName(t, at)) short.read(t, valueAfterName(t, after, false));
  }
  return found();
}

/** The end of an entity name that starts at `from` (it ends at white space, a quote, `>` or `%`), or -1 when it is empty or longer than MAX_ENTITY_NAME. */
function entityNameEnd(text: string, from: number): number {
  const limit = Math.min(text.length, from + MAX_ENTITY_NAME);
  let i = from;
  while (i < limit && !(isSpace(text.charCodeAt(i)) || isQuote(text.charCodeAt(i)) || text.charCodeAt(i) === 62 || text.charCodeAt(i) === 37)) i++;
  return i > from && i < limit ? i : -1;
}

/** `<!ENTITY` at `at`, then white space, a name, white space and a quote: the index of the quote; otherwise where to go on from (nothing read so far can start an entity). */
function entityHead(text: string, at: number): { quote: number; resume: number } {
  const nameFrom = skipSpace(text, at + 8);
  const nameEnd = nameFrom > at + 8 ? entityNameEnd(text, nameFrom) : -1;
  if (nameEnd < 0) return { quote: -1, resume: Math.max(nameFrom, at + 8) };
  const valueFrom = skipSpace(text, nameEnd);
  return valueFrom > nameEnd && isQuote(text.charCodeAt(valueFrom)) ? { quote: valueFrom, resume: valueFrom + 1 } : { quote: -1, resume: nameEnd };
}

/** True when an `<!ENTITY name "...">` of the text holds markup (a `<` or a character reference to it). Each entity is read once: the name is bounded, the closing quote found with `indexOf`. */
function entityHoldsMarkup(text: string): boolean {
  for (let at = text.indexOf("<!ENTITY"); at >= 0; ) {
    const head = entityHead(text, at);
    const close = head.quote < 0 ? -1 : text.indexOf(text[head.quote]!, head.quote + 1);
    if (close >= 0) {
      const inside = text.slice(head.quote + 1, close);
      if (inside.includes("<") || /&#x?0*(?:60|3[cC]);/.test(inside)) return true;
    }
    at = text.indexOf("<!ENTITY", close >= 0 ? close + 1 : head.resume);
  }
  return false;
}

const isGzip = (b: Uint8Array): boolean => b.length >= 2 && b[0] === 0x1f && b[1] === 0x8b;

/** The font file names the text needs, in the renderer's order: none for a picture with no text, else Regular, plus Bold, Italic and BoldItalic as the text asks. */
export function facesFor(bytes: Uint8Array): string[] {
  // A gzip's text cannot be read here (it is opened in the worker): every face, so no text is lost.
  if (isGzip(bytes)) return [...ALL_FACES];
  const text = new TextDecoder("utf-8").decode(bytes);
  const hidden = NESTED.test(text) || entityHoldsMarkup(text);
  if (!hidden && !HAS_TEXT.test(text)) return [];
  const { bold, italic } = boldAndItalic(text.toLowerCase());
  const out: string[] = [FACE_FILES.Regular];
  if (bold) out.push(FACE_FILES.Bold);
  if (italic) out.push(FACE_FILES.Italic);
  if (bold && italic) out.push(FACE_FILES.BoldItalic);
  return out;
}
