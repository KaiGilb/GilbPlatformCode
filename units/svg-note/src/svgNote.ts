// The one line above an SVG, and the words for its hover title. Two lines are possible; one is shown:
//  "Some parts of this picture are not shown."  when the file holds something resvg does not draw (foreignObject, animation, script), CSS it does not
//    apply (svgCss.ts) or text with a character the font has no glyph for (svgText.ts);
//  "Some text is shown in another font."        when only that is so: text names a family that is not sans.
// "Not shown" wins. The title lists every reason found, in short words. Pure.
import { cssParts, unsupportedCss } from "./svgCss";
import { SVG_OTHER_FONT, SVG_PARTS_NOT_SHOWN, undrawnReasons } from "./svgWords";
import { hasText, hasUnshownCharacter, otherFamilies } from "./svgText";

export type SvgNote = { line: string; title: string };
/** The title lists at most this many reasons. */
const MAX_REASONS = 8;

export function svgNote(text: string): SvgNote | null {
  // The style sheets are split once and shared (the split is the dearest scan on a file of style).
  const sheet = cssParts(text);
  const notShown = [...undrawnReasons(text), ...unsupportedCss(text, sheet)];
  if (hasUnshownCharacter(text)) notShown.push("characters the font lacks");
  const fonts = hasText(text) ? otherFamilies(text, sheet).map((f) => `text in ${f}`) : [];
  if (notShown.length === 0 && fonts.length === 0) return null;
  const all = [...notShown, ...fonts];
  const title = all.length > MAX_REASONS ? `${all.slice(0, MAX_REASONS).join("; ")}; and more` : all.join("; ");
  return { line: notShown.length > 0 ? SVG_PARTS_NOT_SHOWN : SVG_OTHER_FONT, title };
}
