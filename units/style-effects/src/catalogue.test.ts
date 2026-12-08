import { describe, expect, test } from "vitest";
import { CATEGORIES, STYLES, styleById, stylesIn, validateChoices } from "./index";

// Kai's 85 entries: id, name, short. The names, scopes and lightning flags are the Solution's
// ("Catalogue: Kai's 85"). The Solution gives names only, so the short texts are Kai-Zen's drafts for Kai to correct.
export const KAI_ENTRIES: readonly (readonly [id: string, name: string, short: string])[] = [
  ["bento-grid", "Bento Grid", "Tile layout"],
  ["glassmorphism", "Glassmorphism", "Frosted glass"],
  ["neumorphism", "Neumorphism", "Soft extrusion"],
  ["claymorphism", "Claymorphism", "Puffy clay"],
  ["neobrutalism", "Neobrutalism", "Hard borders"],
  ["mesh-gradient", "Mesh Gradient", "Blended colour"],
  ["aurora-gradient", "Aurora Gradient", "Drifting light"],
  ["film-grain", "Film Grain", "Fine noise"],
  ["halftone", "Halftone", "Dot pattern"],
  ["duotone", "Duotone", "Two-tone picture"],
  ["glow", "Glow", "Soft halo"],
  ["inner-shadow", "Inner Shadow", "Pressed in"],
  ["layered-shadows", "Layered Shadows", "Deep shadow"],
  ["ambient-shadow", "Ambient Shadow", "Soft shadow"],
  ["backdrop-blur", "Backdrop Blur", "Blurred behind"],
  ["spotlight", "Spotlight", "Pool of light"],
  ["gradient-border", "Gradient Border", "Colour edge"],
  ["specular-highlight", "Specular Highlight", "Shiny glint"],
  ["chromatic-aberration", "Chromatic Aberration", "Colour fringe"],
  ["liquid-glass", "Liquid Glass", "Fluid glass"],
  ["staggered", "Staggered", "One after another"],
  ["spring", "Spring", "Springy motion"],
  ["easing", "Easing", "Smooth curves"],
  ["fade-in", "Fade In", "Gentle appear"],
  ["slide-in", "Slide In", "Glide in"],
  ["scale", "Scale", "Grow and shrink"],
  ["morphing", "Morphing", "Shape change"],
  ["shared-element-transition", "Shared Element Transition", "Carry across"],
  ["flip", "FLIP", "Move from-to"],
  ["overshoot", "Overshoot", "Past and back"],
  ["hitstop", "Hitstop", "Freeze on impact"],
  ["impact-frame", "Impact Frame", "Flash on hit"],
  ["magnetic-button", "Magnetic Button", "Pulled to cursor"],
  ["3d-tilt", "3D Tilt", "Leans with mouse"],
  ["hover-reveal", "Hover Reveal", "Shown on hover"],
  ["hover-lift", "Hover Lift", "Rises on hover"],
  ["cursor-trail", "Cursor Trail", "Following tail"],
  ["custom-cursor", "Custom Cursor", "Own pointer"],
  ["image-magnifier", "Image Magnifier", "Zoom lens"],
  ["ripple", "Ripple", "Touch wave"],
  ["particle-trail", "Particle Trail", "Sparkle tail"],
  ["cursor-following-gradient", "Cursor-following Gradient", "Glow follows mouse"],
  ["parallax", "Parallax", "Layers drift"],
  ["scroll-reveal", "Scroll Reveal", "Appear on scroll"],
  ["scroll-snap", "Scroll Snap", "Page stops"],
  ["scroll-driven-animation", "Scroll-driven Animation", "Scroll moves it"],
  ["sticky-scroll", "Sticky Scroll", "Stays in view"],
  ["horizontal-scroll", "Horizontal Scroll", "Sideways scroll"],
  ["scroll-progress", "Scroll Progress", "Reading bar"],
  ["scroll-scrubbing", "Scroll Scrubbing", "Scroll plays it"],
  ["scrollytelling", "Scrollytelling", "Story by scroll"],
  ["infinite-scroll", "Infinite Scroll", "Never-ending list"],
  ["kinetic", "Kinetic", "Moving type"],
  ["typewriter", "Typewriter", "Typed out"],
  ["text-scramble", "Text Scramble", "Decoding letters"],
  ["gradient-text", "Gradient Text", "Colour fill"],
  ["text-reveal", "Text Reveal", "Words appear"],
  ["marquee", "Marquee", "Scrolling ticker"],
  ["count-up", "Count-up", "Numbers climb"],
  ["variable-font-animation", "Variable Font Animation", "Shifting weight"],
  ["text-stroke", "Text Stroke", "Outlined letters"],
  ["glitch", "Glitch", "Digital flicker"],
  ["masonry", "Masonry", "Staggered columns"],
  ["split-screen", "Split Screen", "Two halves"],
  ["asymmetric", "Asymmetric", "Off-balance grid"],
  ["hero-section", "Hero Section", "Big opening"],
  ["sticky-navigation", "Sticky Navigation", "Menu stays"],
  ["responsive-grid", "Responsive Grid", "Fits any width"],
  ["floating-action-button", "Floating Action Button", "Round action"],
  ["bottom-sheet", "Bottom Sheet", "Slides from below"],
  ["drawer", "Drawer", "Side panel"],
  ["lightbox", "Lightbox", "Full-screen view"],
  ["command-palette", "Command Palette", "Type to do"],
  ["drag-and-drop", "Drag and Drop", "Pick up, drop"],
  ["autocomplete", "Autocomplete", "Suggests as you type"],
  ["debounce", "Debounce", "Wait for pause"],
  ["inline-editing", "Inline Editing", "Edit in place"],
  ["progressive-disclosure", "Progressive Disclosure", "Show more later"],
  ["undo-pattern", "Undo Pattern", "Take it back"],
  ["long-press", "Long Press", "Hold to act"],
  ["swipe-actions", "Swipe Actions", "Swipe for actions"],
  ["rubber-banding", "Rubber Banding", "Elastic edge"],
  ["coyote-time", "Coyote Time", "Grace period"],
  ["optimistic-ui", "Optimistic UI", "Instant feedback"],
  ["perceived-latency", "Perceived Latency", "Feels fast"],
];

const COUNTS = { basics: 6, visual: 13, lighting: 11, animation: 15, mouse: 12, scrolling: 13, typography: 12, layout: 14, ux: 16 } as const;

describe("catalogue", () => {
  test("has 112 entries and the nine categories in order", () => {
    expect(STYLES).toHaveLength(112);
    expect(CATEGORIES.map((c) => c.id)).toEqual(["basics", "visual", "lighting", "animation", "mouse", "scrolling", "typography", "layout", "ux"]);
    expect(CATEGORIES.map((c) => c.name)).toEqual(["Basics", "Visual Styles", "Lighting & Texture", "Animation", "Mouse Interactions", "Scrolling", "Typography", "Layout", "UX Patterns"]);
    for (const c of CATEGORIES) {
      expect(c.blurb.length).toBeGreaterThan(0);
      expect(c.blurb.length).toBeLessThanOrEqual(80);
    }
  });

  test("ids are unique kebab-case", () => {
    const ids = STYLES.map((s) => s.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of ids) expect(id).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/);
  });

  test.each(Object.entries(COUNTS))("category %s has %i entries", (cat, n) => {
    expect(STYLES.filter((s) => s.category === cat)).toHaveLength(n);
  });

  test("the total of the counts is 112", () => {
    expect(Object.values(COUNTS).reduce((a, b) => a + b, 0)).toBe(112);
  });

  test("Kai's 85 entries keep their name and short, and are not flagged added", () => {
    expect(KAI_ENTRIES).toHaveLength(85);
    for (const [id, name, short] of KAI_ENTRIES) {
      const e = styleById(id);
      expect(e, id).toBeDefined();
      expect(e?.name).toBe(name);
      expect(e?.short).toBe(short);
      expect(e?.added, id).toBe(false);
    }
    expect(STYLES.filter((s) => !s.added && s.category !== "basics")).toHaveLength(85);
  });

  test("Kai's entries come first in each category, then the added ones", () => {
    for (const c of CATEGORIES) {
      const flags = stylesIn(c.id).map((s) => s.added);
      const firstAdded = flags.indexOf(true);
      if (firstAdded >= 0) expect(flags.slice(firstAdded).every(Boolean), c.id).toBe(true);
    }
  });

  test("each entry has a short, a plain about of at most 160 characters, and 2 to 5 keywords", () => {
    for (const s of STYLES) {
      expect(s.short.trim().length, s.id).toBeGreaterThan(0);
      expect(s.about.length, s.id).toBeGreaterThan(0);
      expect(s.about.length, s.id).toBeLessThanOrEqual(160);
      expect(s.about, s.id).not.toMatch(/stunning|elevate|seamless/i);
      expect(s.keywords.length, s.id).toBeGreaterThanOrEqual(2);
      expect(s.keywords.length, s.id).toBeLessThanOrEqual(5);
      for (const k of s.keywords) expect(k, s.id).toBe(k.toLowerCase());
    }
  });

  test("choices: at most 3, unique ids, every default passes validateChoices", () => {
    for (const s of STYLES) {
      expect(s.choices.length, s.id).toBeLessThanOrEqual(3);
      expect(new Set(s.choices.map((c) => c.id)).size, s.id).toBe(s.choices.length);
      expect(() => validateChoices(s, {}), s.id).not.toThrow();
      for (const c of s.choices) {
        if (c.kind === "range") expect(c.min).toBeLessThan(c.max);
        if (c.kind === "select") expect(c.options.some((o) => o.value === c.default), `${s.id}.${c.id}`).toBe(true);
      }
    }
  });

  test("Basics go through style-runtime and are app scope; all others are recipes", () => {
    for (const s of STYLES) {
      if (s.category === "basics") {
        expect(s.via).toBe("style-runtime");
        expect(s.scope).toBe("app");
        expect(s.added).toBe(true);
        expect(s.choices).toEqual([]);
        expect(s.instant).toBe(s.id !== "logo");
      } else expect(s.via, s.id).toBe("recipe");
    }
  });

  test("the added entries are 21 beyond Kai's list", () => {
    expect(STYLES.filter((s) => s.added && s.category !== "basics")).toHaveLength(21);
  });
});
