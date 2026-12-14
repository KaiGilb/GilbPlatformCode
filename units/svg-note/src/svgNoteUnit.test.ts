import { describe, expect, it } from "vitest";
import * as unit from "./index";
import { SVG_OTHER_FONT, SVG_PARTS_NOT_SHOWN, SVG_SLOW, SVG_TOO_BIG, SVG_UNREADABLE, svgNote } from "./index";

describe("the package entry", () => {
  it("exports the calls and words a taker uses", () => {
    expect(Object.keys(unit).sort()).toEqual([
      "ALL_FACES", "FACE_FILES", "LIBERATION_RANGES", "SVG_OTHER_FONT", "SVG_PARTS_NOT_SHOWN", "SVG_SLOW", "SVG_TOO_BIG", "SVG_UNREADABLE",
      "cssParts", "dropRequiredFeatures", "facesFor", "hasGlyph", "hasText", "hasUndrawnParts", "hasUnshownCharacter", "isDefaultFont",
      "isSvgTransform", "otherFamilies", "svgNote", "undrawnReasons", "unsupportedCss",
    ]);
  });
  it("the viewer's words are the app's, with no host named", () => {
    expect(SVG_SLOW).toBe("This picture takes too long to draw here.");
    expect(SVG_TOO_BIG).toBe("This picture is too big to show here.");
    expect(SVG_UNREADABLE).toBe("The app can't read this picture.");
    expect(SVG_PARTS_NOT_SHOWN).toBe("Some parts of this picture are not shown.");
    expect(SVG_OTHER_FONT).toBe("Some text is shown in another font.");
  });
  it("no word names a host", () => {
    for (const w of [SVG_SLOW, SVG_TOO_BIG, SVG_UNREADABLE, SVG_PARTS_NOT_SHOWN, SVG_OTHER_FONT]) expect(w).not.toMatch(/gilb/i);
  });
  it("svgNote answers through the package entry", () => {
    expect(svgNote('<svg xmlns="http://www.w3.org/2000/svg"><rect width="1" height="1"/></svg>')).toBeNull();
    expect(svgNote('<svg xmlns="http://www.w3.org/2000/svg"><animate/></svg>')?.line).toBe(SVG_PARTS_NOT_SHOWN);
  });
});
