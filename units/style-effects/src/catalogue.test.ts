import { describe, expect, test } from "vitest";
import { CATEGORIES, STYLES, styleById, stylesIn, validateChoices } from "./index";

// Kai's 85 entries: id, name, short. The names, scopes and lightning flags are the Solution's
// ("Catalogue: Kai's 85"). The Solution gives names only, so the short texts are Kai-Zen's drafts for Kai to correct.
const KAI_ENTRIES: readonly (readonly [id: string, name: string, short: string])[] = [
  ["bento-grid", "Bento Grid", "Apple-style cards"],
  ["glassmorphism", "Glassmorphism", "Frosted glass"],
  ["neumorphism", "Neumorphism", "Soft embossed UI"],
  ["claymorphism", "Claymorphism", "Clay-like 3D"],
  ["neobrutalism", "Neobrutalism", "Bold borders, hard shadows"],
  ["mesh-gradient", "Mesh Gradient", "Blended colors"],
  ["aurora-gradient", "Aurora Gradient", "Northern lights"],
  ["film-grain", "Film Grain", "Cinematic texture"],
  ["halftone", "Halftone", "Retro dots"],
  ["duotone", "Duotone", "Two-tone images"],
  ["glow", "Glow Effect", "Glowing edges"],
  ["inner-shadow", "Inner Shadow", "Recessed depth"],
  ["layered-shadows", "Layered Shadows", "Stacked shadows"],
  ["ambient-shadow", "Ambient Shadow", "Soft shadows"],
  ["backdrop-blur", "Backdrop Blur", "Blurred background"],
  ["spotlight", "Spotlight Effect", "Cursor lighting"],
  ["gradient-border", "Gradient Border", "Gradient edges"],
  ["specular-highlight", "Specular Highlight", "Surface reflections"],
  ["chromatic-aberration", "Chromatic Aberration", "Color separation"],
  ["liquid-glass", "Liquid Glass", "Refractive glass"],
  ["staggered", "Staggered Animation", "Sequential motion"],
  ["spring", "Spring Animation", "Elastic motion"],
  ["easing", "Easing", "Natural acceleration"],
  ["fade-in", "Fade In", "Gradual appearance"],
  ["slide-in", "Slide In", "Sliding entrance"],
  ["scale", "Scale Animation", "Size changes"],
  ["morphing", "Morphing", "Shape transformation"],
  ["shared-element-transition", "Shared Element Transition", "Connected views"],
  ["flip", "FLIP Animation", "Smooth layout changes"],
  ["overshoot", "Overshoot", "Motion beyond target"],
  ["hitstop", "Hitstop", "Impact pause"],
  ["impact-frame", "Impact Frame", "Visual impact"],
  ["magnetic-button", "Magnetic Button", "Cursor attraction"],
  ["3d-tilt", "3D Tilt", "Interactive perspective"],
  ["hover-reveal", "Hover Reveal", "Hidden content"],
  ["hover-lift", "Hover Lift", "Raised elements"],
  ["cursor-trail", "Cursor Trail", "Pointer trail"],
  ["custom-cursor", "Custom Cursor", "Unique pointer"],
  ["image-magnifier", "Image Magnifier", "Local zoom"],
  ["ripple", "Ripple Effect", "Click ripples"],
  ["particle-trail", "Particle Trail", "Moving particles"],
  ["cursor-following-gradient", "Cursor-following Gradient", "Dynamic lighting"],
  ["parallax", "Parallax Scrolling", "Layered movement"],
  ["scroll-reveal", "Scroll Reveal", "Scroll-triggered entrance"],
  ["scroll-snap", "Scroll Snap", "Automatic alignment"],
  ["scroll-driven-animation", "Scroll-driven Animation", "Scroll-linked motion"],
  ["sticky-scroll", "Sticky Scroll", "Pinned elements"],
  ["horizontal-scroll", "Horizontal Scroll", "Sideways scrolling"],
  ["scroll-progress", "Scroll Progress", "Progress indicator"],
  ["scroll-scrubbing", "Scroll Scrubbing", "Scroll-controlled playback"],
  ["scrollytelling", "Scrollytelling", "Interactive storytelling"],
  ["infinite-scroll", "Infinite Scroll", "Continuous loading"],
  ["kinetic", "Kinetic Typography", "Moving text"],
  ["typewriter", "Typewriter Effect", "Character-by-character text"],
  ["text-scramble", "Text Scramble", "Randomized letters"],
  ["gradient-text", "Gradient Text", "Colored gradients"],
  ["text-reveal", "Text Reveal", "Masked appearance"],
  ["marquee", "Text Marquee", "Looping text"],
  ["count-up", "Count-up Animation", "Animated numbers"],
  ["variable-font-animation", "Variable Font Animation", "Changing font properties"],
  ["text-stroke", "Text Stroke", "Outlined text"],
  ["glitch", "Glitch Effect", "Digital distortion"],
  ["masonry", "Masonry Layout", "Pinterest-style grid"],
  ["split-screen", "Split Screen", "Divided views"],
  ["asymmetric", "Asymmetric Layout", "Intentional imbalance"],
  ["hero-section", "Hero Section", "Main visual"],
  ["sticky-navigation", "Sticky Navigation", "Fixed navigation"],
  ["responsive-grid", "Responsive Grid", "Adaptive columns"],
  ["floating-action-button", "Floating Action Button", "Floating primary action"],
  ["bottom-sheet", "Bottom Sheet", "Bottom panel"],
  ["drawer", "Drawer", "Side panel"],
  ["lightbox", "Lightbox", "Enlarged media"],
  ["command-palette", "Command Palette", "Global commands"],
  ["drag-and-drop", "Drag and Drop", "Direct manipulation"],
  ["autocomplete", "Autocomplete", "Input suggestions"],
  ["debounce", "Debounce", "Delayed execution"],
  ["inline-editing", "Inline Editing", "In-place editing"],
  ["progressive-disclosure", "Progressive Disclosure", "Gradual complexity"],
  ["undo-pattern", "Undo Pattern", "Reverse actions"],
  ["long-press", "Long Press", "Hold interaction"],
  ["swipe-actions", "Swipe Actions", "Gesture shortcuts"],
  ["rubber-banding", "Rubber Banding", "Elastic scrolling"],
  ["coyote-time", "Coyote Time", "Forgiving jump timing"],
  ["optimistic-ui", "Optimistic UI", "Instant UI updates"],
  ["perceived-latency", "Perceived Latency", "Making things feel faster"],
];

const COUNTS = { basics: 6, visual: 19, lighting: 14, animation: 22, mouse: 12, scrolling: 13, typography: 17, layout: 14, ux: 16, backgrounds: 5, data: 5 } as const;

describe("catalogue", () => {
  test("has 143 entries and the eleven categories in order", () => {
    expect(STYLES).toHaveLength(143);
    expect(CATEGORIES.map((c) => c.id)).toEqual(["basics", "visual", "lighting", "animation", "mouse", "scrolling", "typography", "layout", "ux", "backgrounds", "data"]);
    expect(CATEGORIES.map((c) => c.name)).toEqual(["Basics", "Visual Styles", "Lighting & Texture", "Animation", "Mouse Interactions", "Scrolling", "Typography", "Layout", "UX Patterns", "Backgrounds & Patterns", "Data Display"]);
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

  test("the total of the counts is 143", () => {
    expect(Object.values(COUNTS).reduce((a, b) => a + b, 0)).toBe(143);
  });

  test("Kai's 85 entries have exactly his name and short, in his order within each category", () => {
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

  test("the added entries are 52 beyond Kai's list", () => {
    expect(STYLES.filter((s) => s.added && s.category !== "basics")).toHaveLength(52);
  });
});
