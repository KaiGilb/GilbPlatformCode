// What an SVG's viewer says. In its own file because both the sealed frame (which cannot import the app's components) and the app use them.
export const SVG_SLOW = "This picture takes too long to draw here.";
export const SVG_TOO_BIG = "This picture is too big to show here.";
export const SVG_UNREADABLE = "The app can't read this picture.";
/** Shown above the picture when the file holds something the viewer does not draw. */
export const SVG_PARTS_NOT_SHOWN = "Some parts of this picture are not shown.";
/** Shown above the picture when text is drawn in another font than the file names (the viewer has Liberation Sans only). */
export const SVG_OTHER_FONT = "Some text is shown in another font.";
/** The SVG text holds one of the things resvg does not draw: an animation or a script (a foreignObject is looked at apart: a browser skips some too). */
const NOT_DRAWN = /<(?:[A-Za-z][\w.-]*:)?(?:(?:script|set)(?=[\s/>])|animate)/i;
const FOREIGN_OBJECT = /<(?:[A-Za-z][\w.-]*:)?foreignObject(?=[\s/>])/gi;
const XHTML = "http://www.w3.org/1999/xhtml";
/** A tag is read up to this many characters, and at most this many foreignObject tags one by one (more count as drawn). */
const MAX_TAG = 4096;
const MAX_FOREIGN_TAGS = 2000;
/** A named entity's value is looked for in this many `<!ENTITY` declarations at most. */
const MAX_ENTITY_DECLS = 5000;

const isSpaceAt = (text: string, i: number): boolean => /\s/.test(text[i] ?? "x");
const skipSpaces = (text: string, from: number): number => {
  let i = from;
  while (isSpaceAt(text, i)) i++;
  return i;
};

/** The quoted value of the declaration `<!ENTITY name "value">` that starts at `at` when it is named `name`: the value, or undefined when it is another entity's (null when it has no quoted value). */
function declValue(text: string, at: number, name: string): string | null | undefined {
  const nameAt = skipSpaces(text, at + 8);
  if (!text.startsWith(name, nameAt) || !isSpaceAt(text, nameAt + name.length)) return undefined;
  const quoteAt = skipSpaces(text, nameAt + name.length);
  const close = text[quoteAt] === '"' || text[quoteAt] === "'" ? text.indexOf(text[quoteAt]!, quoteAt + 1) : -1;
  return close < 0 ? null : text.slice(quoteAt + 1, close);
}

/** The value of the XML entity `name`, from the DOCTYPE's own `<!ENTITY name "value">` (null when none). Read with `indexOf`, never a search from every `<`. */
function entityValue(text: string, name: string): string | null {
  let at = text.indexOf("<!ENTITY");
  for (let n = 0; at >= 0 && n < MAX_ENTITY_DECLS; n++) {
    const value = declValue(text, at, name);
    if (value !== undefined) return value;
    at = text.indexOf("<!ENTITY", at + 8);
  }
  return null;
}

/** An attribute value with its entity references and character references turned into text. */
function expanded(text: string, value: string): string {
  return value
    .replace(/&([A-Za-z_][\w.-]*);/g, (all, name: string) => (/^(?:lt|gt|amp|quot|apos)$/.test(name) ? all : (entityValue(text, name) ?? all)))
    .replace(/&#(x[0-9a-fA-F]+|[0-9]+);/g, (_all, n: string) => String.fromCodePoint(n[0] === "x" ? parseInt(n.slice(1), 16) : parseInt(n, 10)));
}

/**
 * Whether a browser would draw this foreignObject: its `requiredExtensions` (the test of a switch, and of the element on its own) is true only when it lists
 * nothing but the XHTML namespace. Measured in Firefox and Chromium: with Illustrator's namespace, with an empty value, or with XHTML and another, the
 * element is skipped, in a `<switch>` (the fallback is drawn) and out of one; with XHTML or no attribute it is drawn.
 */
function browserDraws(text: string, tag: string): boolean {
  const m = /\srequiredExtensions\s*=\s*(?:"([^"]*)"|'([^']*)')/.exec(tag);
  if (!m) return true;
  const tokens = expanded(text, m[1] ?? m[2] ?? "").trim().split(/\s+/);
  return tokens.length > 0 && tokens.every((t) => t === XHTML);
}

/** True when the text has a foreignObject that a browser draws and resvg does not. */
function hasDrawnForeignObject(text: string): boolean {
  FOREIGN_OBJECT.lastIndex = 0;
  let gt = -2;
  let n = 0;
  for (let m = FOREIGN_OBJECT.exec(text); m; m = FOREIGN_OBJECT.exec(text)) {
    if (++n > MAX_FOREIGN_TAGS) return true;
    // The end of the tag is found once for all the tags before it (a flood of `<foreignObject` with no `>` must not search to the end from each).
    if (gt !== -1 && gt < m.index) gt = text.indexOf(">", m.index);
    const end = gt < 0 ? m.index + MAX_TAG : Math.min(gt, m.index + MAX_TAG);
    if (browserDraws(text, text.slice(m.index, end))) return true;
  }
  return false;
}

export const hasUndrawnParts = (text: string): boolean => NOT_DRAWN.test(text) || hasDrawnForeignObject(text);

/** Short words for what the SVG holds that resvg does not draw (for the line's hover title). */
export function undrawnReasons(text: string): string[] {
  const out: string[] = [];
  const has = (re: RegExp) => re.test(text);
  if (hasDrawnForeignObject(text)) out.push("foreignObject");
  if (has(/<(?:[A-Za-z][\w.-]*:)?(?:set(?=[\s/>])|animate)/i)) out.push("animation");
  if (has(/<(?:[A-Za-z][\w.-]*:)?script(?=[\s/>])/i)) out.push("script");
  return out;
}
