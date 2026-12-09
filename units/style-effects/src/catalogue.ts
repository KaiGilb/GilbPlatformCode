import { BEHAVIOR_IDS } from "./recipes/behaviors.generated";
import type { CategoryEntry, CategoryId, ChoiceOption, ChoiceSpec, Scope, StyleEntry } from "./types";

export const CATEGORIES: readonly CategoryEntry[] = [
  { id: "basics", name: "Basics", blurb: "Colours, background, fonts, buttons, windows and logo." },
  { id: "visual", name: "Visual Styles", blurb: "A whole look for the app or one block." },
  { id: "lighting", name: "Lighting & Texture", blurb: "Shadow, glow, blur and shine on surfaces." },
  { id: "animation", name: "Animation", blurb: "How things appear, move and settle." },
  { id: "mouse", name: "Mouse Interactions", blurb: "How things react to the pointer." },
  { id: "scrolling", name: "Scrolling", blurb: "What happens as the page scrolls." },
  { id: "typography", name: "Typography", blurb: "Moving, filled and outlined text." },
  { id: "layout", name: "Layout", blurb: "How blocks sit on the page." },
  { id: "ux", name: "UX Patterns", blurb: "Habits that make an app feel quick and kind." },
  { id: "backgrounds", name: "Backgrounds & Patterns", blurb: "Stripes, grids, blobs and edges behind your content." },
  { id: "data", name: "Data Display", blurb: "Numbers, tables, rings and timelines." },
];

const range = (id: string, label: string, min: number, max: number, step: number, unit: string, def: number): ChoiceSpec => ({
  id, label, kind: "range", min, max, step, unit, default: String(def),
});
const select = (id: string, label: string, options: readonly (readonly [string, string])[], def: string): ChoiceSpec => ({
  id, label, kind: "select", options: options.map(([value, l]): ChoiceOption => ({ value, label: l })), default: def,
});
const color = (id: string, label: string, def: string): ChoiceSpec => ({ id, label, kind: "color", default: def });

type Motion = StyleEntry["motion"];
interface Row {
  id: string;
  name: string;
  short: string;
  scope: "A" | "P" | "B";
  instant?: boolean;
  added?: boolean;
  about: string;
  keywords: readonly string[];
  choices?: readonly ChoiceSpec[];
  motion?: Motion;
}
const SCOPE: Record<"A" | "P" | "B", Scope> = { A: "app", P: "place", B: "both" };

function make(category: CategoryId, rows: readonly Row[]): StyleEntry[] {
  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    short: r.short,
    category,
    scope: SCOPE[r.scope],
    instant: r.instant ?? false,
    added: r.added ?? false,
    via: category === "basics" ? "style-runtime" : "recipe",
    about: r.about,
    keywords: r.keywords,
    choices: r.choices ?? [],
    motion: r.motion ?? "none",
    hasBehavior: BEHAVIOR_IDS.includes(r.id),
  }));
}

const basics: Row[] = [
  { id: "colours", name: "Colours", short: "Palette and accents", scope: "A", instant: true, added: true, about: "The accent, page, text and surface colours of the whole app, in light and dark. Use it first; every other style reads these colours.", keywords: ["palette", "accent", "theme", "color"] },
  { id: "background", name: "Background", short: "Page tone", scope: "A", instant: true, added: true, about: "The tone behind everything: white, an off-white, a tint or a dark. Changes the page and the surfaces only, not the accent.", keywords: ["page", "paper", "tone", "dark"] },
  { id: "fonts", name: "Fonts", short: "Type pairings", scope: "A", instant: true, added: true, about: "The typefaces for headings and text. Pick a pairing from the open-licence list, for a calm, sharp or warm voice.", keywords: ["typeface", "font", "pairing", "text"] },
  { id: "buttons", name: "Buttons", short: "Button shapes", scope: "A", instant: true, added: true, about: "How every button looks: filled, outlined or soft, with square, rounded or pill corners. Applies to the whole app at once.", keywords: ["button", "corners", "pill", "filled"] },
  { id: "windows", name: "Windows", short: "Panel and dialog look", scope: "A", instant: true, added: true, about: "How panels, cards and dialogs look: flat, outlined, raised or frosted. Applies to every window in the app.", keywords: ["panel", "card", "dialog", "surface"] },
  { id: "logo", name: "Logo", short: "Your mark", scope: "A", instant: false, added: true, about: "The app's logo, from a picture or an SVG. It goes in the header and the sign-in screen.", keywords: ["logo", "brand", "mark", "icon"] },
];

const visual: Row[] = [
  { id: "bento-grid", name: "Bento Grid", short: "Apple-style cards", scope: "P", about: "A grid of tiles in mixed sizes, like a bento box. Good for a start page or a feature overview.", keywords: ["tiles", "grid", "cards", "dashboard"], choices: [range("gap", "Gap", 8, 24, 2, "px", 12), range("radius", "Corner radius", 8, 28, 2, "px", 16)] },
  { id: "glassmorphism", name: "Glassmorphism", short: "Frosted glass", scope: "B", instant: true, about: "Cards of frosted glass that blur the colour behind them. Works best over a colourful page.", keywords: ["glass", "frosted", "blur", "translucent"], choices: [range("blur", "Blur", 4, 32, 2, "px", 16), range("tint", "Glass tint", 15, 80, 5, "%", 35)] },
  { id: "neumorphism", name: "Neumorphism", short: "Soft embossed UI", scope: "B", instant: true, about: "Surfaces that look pushed out of the page by soft light and shadow. Best for few, large controls.", keywords: ["soft", "extruded", "embossed", "shadow"], choices: [range("depth", "Depth", 3, 16, 1, "px", 8), range("strength", "Shadow strength", 10, 40, 2, "%", 22)] },
  { id: "claymorphism", name: "Claymorphism", short: "Clay-like 3D", scope: "B", instant: true, about: "Round, puffy surfaces with a soft inner glow, as if made of clay. Friendly; suits playful or family apps.", keywords: ["clay", "puffy", "round", "3d"], choices: [range("radius", "Roundness", 16, 40, 2, "px", 28), range("puff", "Puffiness", 4, 14, 1, "px", 8)], motion: "stops" },
  { id: "neobrutalism", name: "Neobrutalism", short: "Bold borders, hard shadows", scope: "B", instant: true, about: "Thick black borders and hard offset shadows on flat colour. Loud and honest; suits tools with attitude.", keywords: ["brutalist", "bold", "border", "offset"], choices: [range("offset", "Shadow offset", 2, 12, 1, "px", 6), range("border", "Border width", 2, 5, 1, "px", 3)], motion: "stops" },
  { id: "mesh-gradient", name: "Mesh Gradient", short: "Blended colors", scope: "B", instant: true, about: "A background of soft colour blobs that blend into each other, made from the app's accent. Calm and modern.", keywords: ["gradient", "blend", "background", "colour"], choices: [range("strength", "Colour strength", 10, 70, 5, "%", 35)] },
  { id: "aurora-gradient", name: "Aurora Gradient", short: "Northern lights", scope: "B", instant: true, about: "Slow bands of blurred light that drift across the background. Use behind a hero or a sign-in screen.", keywords: ["aurora", "gradient", "glow", "animated"], choices: [range("speed", "Drift time", 10, 60, 2, "s", 24), range("strength", "Colour strength", 20, 80, 5, "%", 45)], motion: "stops" },
  { id: "film-grain", name: "Film Grain", short: "Cinematic texture", scope: "B", instant: true, about: "A fine layer of noise over the page, like film. Takes the digital flatness off big colour areas.", keywords: ["grain", "noise", "texture", "film"], choices: [range("amount", "Amount", 4, 30, 2, "%", 24)] },
  { id: "halftone", name: "Halftone", short: "Retro dots", scope: "P", about: "A picture seen through a grid of dots, like print. Good for a hero picture or a section header.", keywords: ["dots", "print", "picture", "retro"], choices: [range("dot", "Dot size", 4, 16, 1, "px", 8), range("density", "Dot fill", 20, 48, 2, "%", 38)] },
  { id: "duotone", name: "Duotone", short: "Two-tone images", scope: "P", about: "A picture shown in two colours only, dark and light. Makes mixed pictures look like one set.", keywords: ["two-tone", "picture", "image", "colour"], choices: [color("shadow", "Dark colour", "#2b2f77"), color("highlight", "Light colour", "#f4c7a1")] },
  { id: "minimal-swiss", name: "Minimal (Swiss)", short: "Clean grid", scope: "A", instant: true, added: true, about: "Flat, square and quiet: thin rules, no shadows, small capitals for labels, lots of white space.", keywords: ["swiss", "minimal", "flat", "grid"], choices: [range("rule", "Rule weight", 1, 3, 1, "px", 1)] },
  { id: "dot-grid-background", name: "Dot & Grid Background", short: "Dots and lines", scope: "B", instant: true, added: true, about: "A faint dot grid behind the page, like dotted paper. Suits editors, boards and anything with things to place.", keywords: ["dots", "grid", "paper", "background"], choices: [range("spacing", "Spacing", 12, 40, 2, "px", 24), range("strength", "Dot strength", 8, 40, 2, "%", 22)] },
  { id: "dark-mode-switch", name: "Dark Mode Switch", short: "Light or dark", scope: "A", instant: true, added: true, about: "A button that flips the app between light and dark and remembers the choice. Colours change with a short fade.", keywords: ["dark", "light", "theme", "toggle"], motion: "stops" },
  { id: "corner-shapes", name: "Corner Shapes", short: "Squircle and bevel corners", scope: "B", added: true, about: "Cards and buttons get squircle, bevelled or notched corners instead of plain round ones. Use it to give the app its own shape.", keywords: ["corner", "squircle", "bevel", "shape"], choices: [select("shape", "Shape", [["squircle", "Squircle"], ["bevel", "Bevel"], ["notch", "Notch"], ["scoop", "Scoop"]], "squircle"), range("size", "Corner size", 4, 40, 1, "px", 16)] },
  { id: "paper-texture", name: "Paper Texture", short: "Warm paper surface", scope: "B", added: true, about: "Surfaces look like soft paper with a faint fibre pattern and a warm tone. Use it for notes, journals and reading apps.", keywords: ["paper", "texture", "tactile", "warm"], choices: [select("paper", "Paper", [["cream", "Cream"], ["plain", "White"], ["kraft", "Kraft"]], "cream"), range("grain", "Grain", 0, 100, 5, "%", 40)] },
  { id: "pixel-ui", name: "Pixel UI", short: "Chunky retro pixels", scope: "B", added: true, about: "Square pixel borders, stepped corners and a bitmap-style font. Use it for games, kids' apps and playful tools.", keywords: ["pixel", "retro", "8-bit", "arcade"], choices: [select("font", "Font", [["blocky", "Blocky"], ["thin", "Thin"]], "blocky"), range("pixel-size", "Pixel size", 2, 6, 1, "px", 3), color("accent", "Accent", "#2f9e44")] },
  { id: "terminal-crt", name: "Terminal CRT", short: "Green screen look", scope: "B", added: true, about: "Mono text on a dark screen with a glowing phosphor tone. Use it for dev tools, logs and hacker-style pages.", keywords: ["terminal", "crt", "mono", "console"], choices: [select("phosphor", "Phosphor", [["classic", "Green"], ["amber", "Amber"], ["mono", "White"]], "classic"), range("glow", "Glow", 0, 12, 1, "px", 4)] },
  { id: "soft-keycaps", name: "Soft Keycaps", short: "Raised physical keys", scope: "B", added: true, about: "Buttons look like pressable keys with a lit top and a dark edge below. Use it for tools where buttons are the main thing.", keywords: ["skeuomorphic", "keys", "tactile", "3d"], choices: [range("depth", "Key depth", 2, 10, 1, "px", 5), color("key", "Key colour", "#3b5bdb")], motion: "reduces" },
  { id: "sticker-look", name: "Sticker Look", short: "Die-cut stickers", scope: "B", added: true, about: "Badges and images get a thick white outline, a light shadow and a small tilt, like stuck-on stickers. Use it for fun labels and avatars.", keywords: ["sticker", "outline", "tilt", "badge"], choices: [range("tilt", "Tilt", 0, 8, 1, "deg", 3), range("outline", "Outline", 2, 10, 1, "px", 5)] },
];

const lighting: Row[] = [
  { id: "glow", name: "Glow Effect", short: "Glowing edges", scope: "B", about: "A soft halo of the accent colour around a button or card. Draws the eye to one thing; use it sparingly.", keywords: ["halo", "neon", "shadow", "accent"], choices: [range("size", "Size", 4, 40, 2, "px", 16), range("strength", "Strength", 10, 80, 5, "%", 45)] },
  { id: "inner-shadow", name: "Inner Shadow", short: "Recessed depth", scope: "P", about: "A shadow inside the edge, so a field or well looks pushed into the page. Suits inputs and pressed buttons.", keywords: ["inset", "pressed", "field", "depth"] },
  { id: "layered-shadows", name: "Layered Shadows", short: "Stacked shadows", scope: "B", instant: true, about: "Several soft shadows stacked, from tight to wide, for a natural lift. More real than one big shadow.", keywords: ["shadow", "elevation", "depth", "lift"], choices: [range("layers", "Layers", 2, 5, 1, "", 3)] },
  { id: "ambient-shadow", name: "Ambient Shadow", short: "Soft shadows", scope: "B", instant: true, about: "One wide, faint shadow with no clear direction, as if under room light. Quiet depth for cards.", keywords: ["shadow", "soft", "ambient", "card"], choices: [range("spread", "Spread", 8, 48, 4, "px", 24)] },
  { id: "backdrop-blur", name: "Backdrop Blur", short: "Blurred background", scope: "P", about: "Blurs whatever is behind a bar or panel, so text on top stays readable. Good for sticky headers and menus.", keywords: ["blur", "header", "overlay", "frosted"], choices: [range("blur", "Blur", 4, 32, 2, "px", 12)] },
  { id: "spotlight", name: "Spotlight Effect", short: "Cursor lighting", scope: "P", about: "A pool of light on a card that follows the pointer. Makes a grid of cards feel alive.", keywords: ["light", "cursor", "card", "hover"], motion: "stops" },
  { id: "gradient-border", name: "Gradient Border", short: "Gradient edges", scope: "P", about: "A border that fades from one colour to another around a card or button. Marks a featured item.", keywords: ["border", "gradient", "edge", "featured"], choices: [range("width", "Width", 1, 4, 1, "px", 2)] },
  { id: "specular-highlight", name: "Specular Highlight", short: "Surface reflections", scope: "P", about: "A thin bright edge and glint on a surface, as if light hits a polished object. Suits buttons and badges.", keywords: ["shine", "gloss", "glint", "edge"] },
  { id: "chromatic-aberration", name: "Chromatic Aberration", short: "Color separation", scope: "P", about: "A faint red and blue fringe at the edges of text or a picture, like a lens. A strong effect; use on a headline.", keywords: ["fringe", "lens", "rgb", "glitch"] },
  { id: "liquid-glass", name: "Liquid Glass", short: "Refractive glass", scope: "P", about: "Clear, rounded glass that bends the light behind it, with a bright rim. Suits floating bars and small panels.", keywords: ["glass", "refraction", "rim", "clear"], choices: [range("blur", "Blur", 0, 24, 2, "px", 6)] },
  { id: "shimmer", name: "Shimmer", short: "Passing shine", scope: "P", added: true, about: "A band of light that sweeps across a surface now and then. Shows that something is loading or special.", keywords: ["shine", "sweep", "loading", "highlight"], motion: "stops" },
  { id: "scanlines", name: "Scanlines", short: "Fine screen lines", scope: "B", added: true, about: "Thin dark lines run across a block, like an old screen. Use it on hero images or a retro theme.", keywords: ["scanline", "crt", "retro", "overlay"], choices: [range("strength", "Strength", 5, 50, 5, "%", 20), range("spacing", "Line spacing", 2, 8, 1, "px", 4)] },
  { id: "neon-sign", name: "Neon Sign", short: "Glowing tube text", scope: "B", added: true, about: "Text and borders glow like neon tubes on a dark background. Use it for headings, nightlife and gaming pages.", keywords: ["neon", "glow", "sign", "dark"], choices: [color("tube", "Tube colour", "#ff4fd8"), range("glow", "Glow", 2, 30, 1, "px", 12), select("flicker", "Flicker", [["off", "Off"], ["slow", "Slow"]], "off")], motion: "reduces" },
  { id: "border-beam", name: "Border Beam", short: "Light runs round edge", scope: "B", added: true, about: "A bright spot travels around a card's border. Use it to mark one featured card or a pro plan.", keywords: ["beam", "border", "conic", "highlight"], choices: [color("beam", "Beam colour", "#7c9cff"), range("speed", "Lap time", 2, 12, 1, "s", 6), range("width", "Width", 1, 4, 1, "px", 2)], motion: "stops" },
];

const animation: Row[] = [
  { id: "staggered", name: "Staggered Animation", short: "Sequential motion", scope: "B", about: "List items and cards appear one by one with a small delay, not all at once. Guides the eye down the page.", keywords: ["stagger", "sequence", "list", "delay"], choices: [range("delay", "Delay between items", 20, 200, 10, "ms", 60)], motion: "stops" },
  { id: "spring", name: "Spring Animation", short: "Elastic motion", scope: "A", instant: true, about: "Movement that overshoots a little and settles, like a spring. Makes menus and buttons feel physical.", keywords: ["bounce", "physics", "settle", "motion"], choices: [select("feel", "Feel", [["soft", "Soft"], ["medium", "Medium"], ["bouncy", "Bouncy"]], "medium")], motion: "reduces" },
  { id: "easing", name: "Easing", short: "Natural acceleration", scope: "A", instant: true, about: "The speed curve of every transition, so movement starts and stops gently. One setting for the whole app.", keywords: ["curve", "timing", "transition", "smooth"], choices: [select("curve", "Curve", [["standard", "Standard"], ["gentle", "Gentle"], ["snappy", "Snappy"]], "standard"), range("speed", "Base duration", 100, 500, 20, "ms", 220)], motion: "reduces" },
  { id: "fade-in", name: "Fade In", short: "Gradual appearance", scope: "B", about: "Content fades in as it shows. The plainest way to make a change feel calm.", keywords: ["fade", "appear", "opacity", "enter"], choices: [range("duration", "Duration", 100, 800, 50, "ms", 300)], motion: "stops" },
  { id: "slide-in", name: "Slide In", short: "Sliding entrance", scope: "B", about: "Content glides in from a side or from below as it appears. Shows where it came from.", keywords: ["slide", "enter", "glide", "direction"], choices: [select("from", "From", [["bottom", "Bottom"], ["left", "Left"], ["right", "Right"], ["top", "Top"]], "bottom"), range("distance", "Distance", 8, 64, 4, "px", 24)], motion: "stops" },
  { id: "scale", name: "Scale Animation", short: "Size changes", scope: "B", about: "Elements grow slightly when pointed at or pressed, or pop in from a smaller size. Small cue, large effect.", keywords: ["zoom", "grow", "press", "pop"], choices: [range("amount", "Amount", 2, 20, 1, "%", 6)], motion: "reduces" },
  { id: "morphing", name: "Morphing", short: "Shape transformation", scope: "P", about: "One shape turns into another, such as a button into a dialog or a plus into a cross. Links two states.", keywords: ["morph", "shape", "transform", "icon"], motion: "stops" },
  { id: "shared-element-transition", name: "Shared Element Transition", short: "Connected views", scope: "P", about: "A picture or card moves from a list to its detail page instead of vanishing. Keeps the person oriented.", keywords: ["shared", "transition", "detail", "view"], motion: "stops" },
  { id: "flip", name: "FLIP Animation", short: "Smooth layout changes", scope: "P", about: "When items change place, they glide from the old spot to the new one. Good for sorted lists and reordering.", keywords: ["reorder", "list", "move", "layout"], motion: "stops" },
  { id: "overshoot", name: "Overshoot", short: "Motion beyond target", scope: "A", instant: true, about: "Things go a little past their end point and come back. A lively touch for pop-ups and toggles.", keywords: ["overshoot", "bounce", "pop", "back"], choices: [range("amount", "Amount", 5, 30, 5, "%", 12)], motion: "reduces" },
  { id: "hitstop", name: "Hitstop", short: "Impact pause", scope: "P", about: "A very short freeze at the moment of a hit or a big click, borrowed from games. Gives weight to the action.", keywords: ["freeze", "impact", "game", "pause"], motion: "stops" },
  { id: "impact-frame", name: "Impact Frame", short: "Visual impact", scope: "P", about: "A one-frame flash of strong contrast when something lands. Use for a big result, such as a finished task.", keywords: ["flash", "impact", "contrast", "game"], motion: "stops" },
  { id: "page-transition", name: "Page Transition", short: "Page to page", scope: "A", added: true, about: "A short crossfade or slide when the app changes page, using the browser's view transitions.", keywords: ["page", "route", "view", "crossfade"], motion: "stops" },
  { id: "confetti", name: "Confetti", short: "Celebration burst", scope: "P", added: true, about: "A burst of coloured paper from a button or card when something is done. Rare, so it stays special.", keywords: ["celebrate", "burst", "done", "party"], motion: "stops" },
  { id: "reduced-motion", name: "Reduced Motion", short: "Calm on request", scope: "A", added: true, about: "Follows the system setting for less motion and turns movement down across the app. For access; add it to every app.", keywords: ["access", "calm", "motion", "preference"], motion: "stops" },
  { id: "theme-reveal-transition", name: "Theme Reveal", short: "Circle wipe on toggle", scope: "A", added: true, about: "Switching light and dark wipes the new theme out from the button in a circle. Use it to make the toggle feel good.", keywords: ["view-transition", "theme", "wipe", "circle"], choices: [select("shape", "Shape", [["circle", "Circle"], ["diagonal", "Diagonal"], ["fade", "Fade"]], "circle"), range("duration", "Duration", 200, 1200, 50, "ms", 500)], motion: "stops" },
  { id: "starting-style-entry", name: "Entry From Nothing", short: "Smooth pop-in on show", scope: "A", added: true, about: "Menus, dialogs and new list items fade and rise in when they appear, then reverse when closed. No script needed for the motion.", keywords: ["starting-style", "popover", "enter", "exit"], choices: [select("from", "Comes from", [["below", "Below"], ["above", "Above"], ["scale", "Small"]], "below"), range("duration", "Duration", 100, 600, 50, "ms", 250)], motion: "stops" },
  { id: "shake-error", name: "Shake On Error", short: "Field shakes if wrong", scope: "A", added: true, about: "A field or card shakes once when input is wrong. Use it beside the error text, never alone.", keywords: ["shake", "error", "form", "feedback"], choices: [range("strength", "Strength", 2, 12, 1, "px", 6), range("duration", "Duration", 200, 600, 50, "ms", 400)], motion: "stops" },
  { id: "pulse-ping", name: "Pulse Ping", short: "Soft attention ring", scope: "B", added: true, about: "A small ring pulses out from a dot or button. Use it for \"live\", \"new\" or \"recording\" marks.", keywords: ["pulse", "ping", "live", "badge"], choices: [color("ring", "Ring colour", "#e8590c"), range("speed", "Pulse time", 1, 4, 0.5, "s", 2)], motion: "stops" },
  { id: "svg-line-draw", name: "Line Draw", short: "Strokes draw themselves", scope: "B", added: true, about: "Icons, underlines and checkmarks draw on as if pen-written. Use it for success ticks and hero line art.", keywords: ["svg", "stroke", "draw", "path"], choices: [range("duration", "Duration", 300, 2000, 100, "ms", 900), select("trigger", "Starts", [["load", "On load"], ["scroll", "On scroll"]], "load")], motion: "stops" },
  { id: "icon-morph-toggle", name: "Icon Morph Toggle", short: "Menu icon turns to X", scope: "A", added: true, about: "A menu icon bends into a close icon when pressed. Use it for menus, play/pause and expand toggles.", keywords: ["icon", "morph", "hamburger", "toggle"], choices: [select("icon", "Icon", [["menu-close", "Menu to close"], ["plus-minus", "Plus to minus"], ["play-pause", "Play to pause"]], "menu-close"), range("duration", "Duration", 150, 500, 50, "ms", 250)], motion: "reduces" },
  { id: "auto-height-expand", name: "Auto Height Expand", short: "Panels grow to fit", scope: "A", added: true, about: "Panels open to their real height, smoothly, with no fixed pixel guess. Use it for details, FAQs and filters.", keywords: ["height", "interpolate-size", "expand", "details"], choices: [range("duration", "Duration", 150, 600, 50, "ms", 300), select("easing", "Easing", [["ease", "Ease"], ["spring", "Spring"]], "ease")], motion: "stops" },
];

const mouse: Row[] = [
  { id: "magnetic-button", name: "Magnetic Button", short: "Cursor attraction", scope: "P", about: "A button leans toward the pointer as it comes near. A playful touch for one main button.", keywords: ["magnet", "button", "pointer", "pull"], motion: "stops" },
  { id: "3d-tilt", name: "3D Tilt", short: "Interactive perspective", scope: "P", about: "A card tilts in 3D toward the pointer and settles back. Good for a few cards or pictures.", keywords: ["tilt", "3d", "card", "perspective"], choices: [range("angle", "Tilt angle", 4, 20, 2, "deg", 10)], motion: "stops" },
  { id: "hover-reveal", name: "Hover Reveal", short: "Hidden content", scope: "P", about: "Extra text or buttons appear when the pointer is over an item. Keeps lists tidy; touch screens need a tap fallback.", keywords: ["hover", "reveal", "actions", "list"], motion: "reduces" },
  { id: "hover-lift", name: "Hover Lift", short: "Raised elements", scope: "B", about: "A card rises a little and its shadow grows when the pointer is over it. Says plainly: this is clickable.", keywords: ["hover", "lift", "card", "shadow"], choices: [range("lift", "Lift", 2, 12, 1, "px", 4)], motion: "stops" },
  { id: "cursor-trail", name: "Cursor Trail", short: "Pointer trail", scope: "A", about: "A soft tail follows the pointer around the page. Decoration for creative sites, not for work tools.", keywords: ["cursor", "trail", "pointer", "follow"], motion: "stops" },
  { id: "custom-cursor", name: "Custom Cursor", short: "Unique pointer", scope: "A", about: "Replaces the pointer with a dot or ring that grows over links. Keep the real pointer for text fields.", keywords: ["cursor", "pointer", "ring", "dot"], motion: "reduces" },
  { id: "image-magnifier", name: "Image Magnifier", short: "Local zoom", scope: "P", about: "A round lens that magnifies the part of a picture under the pointer. Good for products and maps.", keywords: ["zoom", "lens", "image", "magnify"] },
  { id: "ripple", name: "Ripple Effect", short: "Click ripples", scope: "B", about: "A wave spreads from the point of a click or tap. Confirms the press, as in material design.", keywords: ["ripple", "click", "wave", "feedback"], motion: "stops" },
  { id: "particle-trail", name: "Particle Trail", short: "Moving particles", scope: "A", about: "Small sparks fall from the pointer as it moves. Pure play; use on a landing page or a game.", keywords: ["particles", "sparkle", "cursor", "trail"], motion: "stops" },
  { id: "cursor-following-gradient", name: "Cursor-following Gradient", short: "Dynamic lighting", scope: "P", about: "A soft colour glow in a block that moves with the pointer. Makes a flat panel feel lit from the mouse.", keywords: ["gradient", "cursor", "glow", "follow"], motion: "stops" },
  { id: "tooltip", name: "Tooltip", short: "Hint on hover", scope: "P", added: true, about: "A small label that shows what an icon or button does, on hover and on keyboard focus.", keywords: ["hint", "label", "hover", "help"], motion: "reduces" },
  { id: "focus-ring", name: "Focus Ring", short: "Keyboard outline", scope: "A", added: true, about: "A clear outline on the item the keyboard is on. Needed for access; one style for every control in the app.", keywords: ["focus", "keyboard", "outline", "access"], choices: [range("width", "Width", 2, 4, 1, "px", 2)] },
];

const scrolling: Row[] = [
  { id: "parallax", name: "Parallax Scrolling", short: "Layered movement", scope: "P", about: "Background and foreground move at different speeds while scrolling, which adds depth to a hero section.", keywords: ["parallax", "depth", "layers", "hero"], motion: "stops" },
  { id: "scroll-reveal", name: "Scroll Reveal", short: "Scroll-triggered entrance", scope: "B", about: "Blocks fade or slide in as they come into view. Makes a long page feel paced.", keywords: ["reveal", "scroll", "appear", "view"], motion: "stops" },
  { id: "scroll-snap", name: "Scroll Snap", short: "Automatic alignment", scope: "P", about: "Scrolling stops cleanly on each section or card, not between them. Good for galleries and step lists.", keywords: ["snap", "section", "carousel", "stop"] },
  { id: "scroll-driven-animation", name: "Scroll-driven Animation", short: "Scroll-linked motion", scope: "P", about: "An animation whose progress follows the scroll position, in plain CSS. Moves only when the person scrolls.", keywords: ["scroll", "timeline", "css", "animation"], motion: "stops" },
  { id: "sticky-scroll", name: "Sticky Scroll", short: "Pinned elements", scope: "P", about: "One block stays on screen while the text beside it scrolls past. Good for a picture with a long story.", keywords: ["sticky", "pin", "story", "side"] },
  { id: "horizontal-scroll", name: "Horizontal Scroll", short: "Sideways scrolling", scope: "P", about: "A row that scrolls sideways, such as cards or a timeline. Show part of the next item so people see there is more.", keywords: ["horizontal", "row", "swipe", "cards"] },
  { id: "scroll-progress", name: "Scroll Progress", short: "Progress indicator", scope: "A", about: "A thin bar at the top that fills as the person reads down the page. Shows how much is left.", keywords: ["progress", "bar", "reading", "top"], motion: "reduces" },
  { id: "scroll-scrubbing", name: "Scroll Scrubbing", short: "Scroll-controlled playback", scope: "P", about: "Scrolling plays a sequence forward and backward, like a video under the finger. Heavy; use once, if at all.", keywords: ["scrub", "sequence", "video", "scroll"], motion: "stops" },
  { id: "scrollytelling", name: "Scrollytelling", short: "Interactive storytelling", scope: "P", about: "A story told in steps: text scrolls, and the picture or chart beside it changes with each step.", keywords: ["story", "steps", "chart", "scroll"], motion: "stops" },
  { id: "infinite-scroll", name: "Infinite Scroll", short: "Continuous loading", scope: "P", about: "More items load as the person nears the end of a list. Good for feeds; give long lists a way to jump or stop.", keywords: ["infinite", "feed", "load", "list"] },
  { id: "hide-on-scroll-header", name: "Hide-on-scroll Header", short: "Header slides away", scope: "P", added: true, about: "The header slides away when scrolling down and returns when scrolling up. Gives the page more room.", keywords: ["header", "hide", "scroll", "nav"], motion: "reduces" },
  { id: "back-to-top", name: "Back to Top", short: "Jump to top", scope: "A", added: true, about: "A small button that appears after a long scroll and takes the person back to the top of the page.", keywords: ["top", "button", "scroll", "jump"], motion: "reduces" },
  { id: "pull-to-refresh", name: "Pull to Refresh", short: "Pull to reload", scope: "P", added: true, about: "Pulling a list down past its top reloads it, as on a phone. Show a clear spinner and a limit.", keywords: ["refresh", "pull", "reload", "mobile"], motion: "reduces" },
];

const typography: Row[] = [
  { id: "kinetic", name: "Kinetic Typography", short: "Moving text", scope: "P", about: "Letters or words that move, stretch or slide as part of the message. Use on one headline.", keywords: ["kinetic", "moving", "headline", "type"], motion: "stops" },
  { id: "typewriter", name: "Typewriter Effect", short: "Character-by-character text", scope: "P", about: "Text appears one letter at a time, with a blinking cursor. Good for a short line in a hero or a chat reply.", keywords: ["typing", "cursor", "text", "reveal"], choices: [range("speed", "Letter time", 20, 120, 10, "ms", 50)], motion: "stops" },
  { id: "text-scramble", name: "Text Scramble", short: "Randomized letters", scope: "P", about: "Random letters settle into the real words, like a code being cracked. Suits tech and game themes.", keywords: ["scramble", "decode", "random", "letters"], motion: "stops" },
  { id: "gradient-text", name: "Gradient Text", short: "Colored gradients", scope: "P", about: "Headline letters filled with a gradient of the accent colour. Keep it to a word or two, and keep it readable.", keywords: ["gradient", "headline", "colour", "text"] },
  { id: "text-reveal", name: "Text Reveal", short: "Masked appearance", scope: "P", about: "Words or lines slide up out of a mask, one after another. A calm, clear way to open a section.", keywords: ["reveal", "mask", "words", "lines"], motion: "stops" },
  { id: "marquee", name: "Text Marquee", short: "Looping text", scope: "P", about: "A line of text or logos that scrolls sideways forever. Pauses on hover and stops for reduced motion.", keywords: ["ticker", "scroll", "logos", "loop"], choices: [range("speed", "Loop time", 10, 60, 2, "s", 24)], motion: "stops" },
  { id: "count-up", name: "Count-up Animation", short: "Animated numbers", scope: "P", about: "A number counts up to its final value when it comes into view. Good for key figures on a start page.", keywords: ["counter", "number", "stats", "animate"], motion: "stops" },
  { id: "variable-font-animation", name: "Variable Font Animation", short: "Changing font properties", scope: "P", about: "Text changes weight or width smoothly, for example on hover. Needs a variable font.", keywords: ["variable", "weight", "font", "hover"], motion: "stops" },
  { id: "text-stroke", name: "Text Stroke", short: "Outlined text", scope: "P", about: "Large letters drawn as an outline with no fill. Works for big display words only; small outline text is hard to read.", keywords: ["outline", "stroke", "display", "letters"], choices: [range("width", "Line width", 1, 4, 1, "px", 2)] },
  { id: "glitch", name: "Glitch Effect", short: "Digital distortion", scope: "P", about: "Text that flickers and splits for a moment, like a broken screen. Use on a title; stops with reduced motion.", keywords: ["glitch", "flicker", "digital", "text"], motion: "stops" },
  { id: "fluid-type-scale", name: "Fluid Type Scale", short: "Scales with screen", scope: "A", instant: true, added: true, about: "Text sizes that grow smoothly with the screen width, with no jumps. One scale for headings and text.", keywords: ["fluid", "responsive", "size", "scale"], choices: [select("ratio", "Step ratio", [["1.2", "Minor third (1.2)"], ["1.25", "Major third (1.25)"], ["1.333", "Fourth (1.333)"]], "1.25")] },
  { id: "highlight-marker", name: "Highlight Marker", short: "Marker strokes", scope: "P", added: true, about: "A swipe of colour behind a word, like a highlighter pen. Draws the eye to the key words in a text.", keywords: ["highlight", "marker", "emphasis", "underline"], motion: "reduces" },
  { id: "balanced-text", name: "Balanced Text", short: "Even headings, tidy lines", scope: "B", added: true, about: "Headings break into even lines and paragraphs avoid lone last words. Use it on every page; it costs nothing.", keywords: ["text-wrap", "balance", "pretty", "headings"], choices: [select("mode", "Mode", [["balance", "Headings"], ["pretty", "Paragraphs"], ["both", "Both"]], "balance"), range("max-width", "Line width", 30, 80, 5, "ch", 60)] },
  { id: "drop-cap", name: "Drop Cap", short: "Big first letter", scope: "P", added: true, about: "The first letter of an article is large and sits over two or three lines. Use it for stories and long reads.", keywords: ["drop-cap", "initial", "editorial", "article"], choices: [range("lines", "Lines tall", 2, 4, 1, "", 3), select("style", "Style", [["serif", "Serif"], ["bold", "Bold"], ["colour", "Coloured"]], "serif"), color("letter", "Letter colour (Coloured style)", "#3b5bdb")] },
  { id: "odometer", name: "Odometer Digits", short: "Rolling number digits", scope: "B", added: true, about: "Each digit of a number rolls up or down when the value changes. Use it for counters and prices.", keywords: ["odometer", "digits", "counter", "roll"], choices: [range("duration", "Duration", 200, 1200, 100, "ms", 600), select("direction", "Direction", [["up", "Up"], ["down", "Down"]], "up")], motion: "stops" },
  { id: "pull-quote", name: "Pull Quote", short: "Large side quote", scope: "P", added: true, about: "A key line is set large, with a rule or quote mark, and sits beside or between paragraphs. Use it to break up long text.", keywords: ["quote", "editorial", "pull", "blockquote"], choices: [select("mark", "Mark", [["rule", "Rule"], ["quote", "Quote mark"], ["none", "None"]], "rule"), select("align", "Align", [["left", "Left"], ["centre", "Centre"], ["hang", "Hanging"]], "left")] },
  { id: "wavy-underline", name: "Wavy Underline", short: "Squiggly line under text", scope: "B", added: true, about: "A wavy line under words, with set colour and gap. Use it for hints, spelling cues or playful emphasis.", keywords: ["underline", "wavy", "squiggle", "decoration"], choices: [color("line", "Line colour", "#e03131"), range("thickness", "Thickness", 1, 4, 1, "px", 2), range("offset", "Gap", 2, 8, 1, "px", 4)] },
];

const layout: Row[] = [
  { id: "masonry", name: "Masonry Layout", short: "Pinterest-style grid", scope: "P", about: "Cards of different heights packed into columns with no gaps. Good for pictures and notes.", keywords: ["masonry", "columns", "pictures", "cards"], choices: [range("columns", "Columns", 2, 5, 1, "", 3)] },
  { id: "split-screen", name: "Split Screen", short: "Divided views", scope: "P", about: "The screen divides into two halves, such as a picture and a form. Stacks on a phone.", keywords: ["split", "halves", "two", "sign-in"] },
  { id: "asymmetric", name: "Asymmetric Layout", short: "Intentional imbalance", scope: "P", about: "A layout that is deliberately off-centre, with one big block and small ones around it. Gives a page character.", keywords: ["asymmetric", "offset", "editorial", "grid"] },
  { id: "hero-section", name: "Hero Section", short: "Main visual", scope: "P", about: "The big first block of a page: a headline, a line of text and one main button. Says what the app is for.", keywords: ["hero", "headline", "landing", "cta"] },
  { id: "sticky-navigation", name: "Sticky Navigation", short: "Fixed navigation", scope: "A", about: "The menu bar stays at the top while the page scrolls under it. Keeps the way around always in reach.", keywords: ["sticky", "navigation", "menu", "header"] },
  { id: "responsive-grid", name: "Responsive Grid", short: "Adaptive columns", scope: "P", about: "A grid that adds or drops columns as the space changes, with no fixed counts. Cards always fit.", keywords: ["grid", "responsive", "columns", "auto"], choices: [range("min", "Smallest card", 160, 360, 20, "px", 240)] },
  { id: "floating-action-button", name: "Floating Action Button", short: "Floating primary action", scope: "A", about: "A round button fixed in a corner for the main action, such as add or compose. One per screen.", keywords: ["fab", "button", "action", "corner"] },
  { id: "bottom-sheet", name: "Bottom Sheet", short: "Bottom panel", scope: "P", about: "A panel that slides up from the bottom edge for choices or details. Easy to reach with a thumb.", keywords: ["sheet", "bottom", "mobile", "panel"], motion: "reduces" },
  { id: "drawer", name: "Drawer", short: "Side panel", scope: "P", about: "A panel that slides in from the side for a menu or settings, with the page dimmed behind it.", keywords: ["drawer", "side", "menu", "panel"], motion: "reduces" },
  { id: "lightbox", name: "Lightbox", short: "Enlarged media", scope: "B", about: "A picture opens large over a dimmed page, with a close button and arrows to the next one.", keywords: ["lightbox", "gallery", "image", "overlay"], motion: "reduces" },
  { id: "tabs", name: "Tabs", short: "Switch panels", scope: "P", added: true, about: "A row of labels that switches between panels in the same place. Good for a few related views.", keywords: ["tabs", "panels", "switch", "views"] },
  { id: "accordion", name: "Accordion", short: "Fold open", scope: "P", added: true, about: "Headings that open and close their text, one by one. Good for questions and answers.", keywords: ["accordion", "fold", "faq", "collapse"], motion: "reduces" },
  { id: "carousel", name: "Carousel", short: "Slide row", scope: "P", added: true, about: "A row of slides with arrows and dots, one or a few in view. Show the count so people know how many there are.", keywords: ["carousel", "slides", "gallery", "row"], motion: "reduces" },
  { id: "toast-notifications", name: "Toast Notifications", short: "Brief messages", scope: "A", added: true, about: "Short messages that appear in a corner and leave by themselves, such as Saved. One look for the whole app.", keywords: ["toast", "message", "notice", "saved"], motion: "reduces" },
];

const ux: Row[] = [
  { id: "command-palette", name: "Command Palette", short: "Global commands", scope: "A", about: "A search box opened with Ctrl or Cmd and K that finds any page or action by typing. Fast for people who know the app.", keywords: ["command", "search", "shortcut", "palette"] },
  { id: "drag-and-drop", name: "Drag and Drop", short: "Direct manipulation", scope: "P", about: "Items can be picked up and dropped in a new place. Always add a keyboard way to move them as well.", keywords: ["drag", "drop", "reorder", "move"] },
  { id: "autocomplete", name: "Autocomplete", short: "Input suggestions", scope: "P", about: "A list of matches under a field while the person types, to pick from. Saves typing and mistakes.", keywords: ["autocomplete", "suggest", "search", "field"] },
  { id: "debounce", name: "Debounce", short: "Delayed execution", scope: "P", about: "Waits until the person stops typing before searching or saving. Fewer flickers and fewer server calls.", keywords: ["debounce", "search", "typing", "delay"], choices: [range("wait", "Wait", 100, 800, 50, "ms", 300)] },
  { id: "inline-editing", name: "Inline Editing", short: "In-place editing", scope: "P", about: "Click a text to change it right there, with no extra page or dialog. Enter saves, Escape cancels.", keywords: ["inline", "edit", "rename", "field"] },
  { id: "progressive-disclosure", name: "Progressive Disclosure", short: "Gradual complexity", scope: "P", about: "Show the few things most people need and keep the rest behind a More link. Keeps screens calm.", keywords: ["progressive", "more", "advanced", "simple"] },
  { id: "undo-pattern", name: "Undo Pattern", short: "Reverse actions", scope: "B", about: "Instead of asking Are you sure, do the action and offer Undo for a few seconds. Faster and kinder.", keywords: ["undo", "delete", "confirm", "restore"] },
  { id: "long-press", name: "Long Press", short: "Hold interaction", scope: "P", about: "Holding a button or item for a moment starts the action, with a ring that fills. Guards against slips.", keywords: ["hold", "press", "confirm", "mobile"], motion: "reduces" },
  { id: "swipe-actions", name: "Swipe Actions", short: "Gesture shortcuts", scope: "P", about: "Swiping a list row sideways shows actions, such as delete or archive. Add buttons for people who cannot swipe.", keywords: ["swipe", "row", "actions", "mobile"], motion: "reduces" },
  { id: "rubber-banding", name: "Rubber Banding", short: "Elastic scrolling", scope: "A", about: "Content stretches a little past its edge when pulled and snaps back. Tells the person they have reached the end.", keywords: ["elastic", "bounce", "edge", "overscroll"], motion: "stops" },
  { id: "coyote-time", name: "Coyote Time", short: "Forgiving jump timing", scope: "P", about: "A short grace period that still counts a click or drop a little late or off target. Forgiving where it matters.", keywords: ["grace", "forgiving", "target", "game"] },
  { id: "optimistic-ui", name: "Optimistic UI", short: "Instant UI updates", scope: "B", about: "Shows the result at once and sends it to the server in the background. If it fails, it puts things back and says so.", keywords: ["optimistic", "instant", "save", "feedback"] },
  { id: "perceived-latency", name: "Perceived Latency", short: "Making things feel faster", scope: "B", about: "Tricks that make waiting feel short: show something at once, keep the screen moving, show progress.", keywords: ["latency", "speed", "loading", "wait"] },
  { id: "skeleton-loading", name: "Skeleton Loading", short: "Placeholder shapes", scope: "P", added: true, about: "Grey shapes in the form of the coming content while it loads. Calmer than a spinner and keeps the layout still.", keywords: ["skeleton", "loading", "placeholder", "shimmer"], motion: "stops" },
  { id: "empty-state", name: "Empty State", short: "Nothing here yet", scope: "P", added: true, about: "What a list shows when it has no items: a short line and the one button to add the first. Never a blank page.", keywords: ["empty", "blank", "first", "start"] },
  { id: "keyboard-shortcuts", name: "Keyboard Shortcuts", short: "Keys for speed", scope: "A", added: true, about: "Single keys for common actions, with a help sheet that lists them. Press the question mark to see all.", keywords: ["keyboard", "shortcuts", "keys", "help"] },
];

const backgrounds: Row[] = [
  { id: "diagonal-stripes", name: "Diagonal Stripes", short: "Striped panel fill", scope: "B", added: true, about: "Soft diagonal stripes behind a block, with the angle and colour set. Use it for banners, draft marks and busy states.", keywords: ["stripes", "pattern", "diagonal", "repeating"], choices: [range("angle", "Angle", 0, 90, 5, "deg", 45), range("width", "Stripe width", 4, 24, 2, "px", 10), color("stripe", "Stripe colour", "#3b5bdb")] },
  { id: "masked-grid-fade", name: "Fading Grid", short: "Grid fades to edges", scope: "B", added: true, about: "A fine grid sits behind the hero and fades out toward the edges. Use it for tech and product pages.", keywords: ["grid", "mask", "radial", "hero"], choices: [range("cell", "Cell size", 16, 64, 4, "px", 32), select("fade", "Fade", [["radial", "From the centre"], ["bottom", "Toward the bottom"]], "radial"), color("line", "Line colour", "#8a8f98")] },
  { id: "blob-float", name: "Floating Blobs", short: "Slow soft colour blobs", scope: "B", added: true, about: "Big blurred colour shapes drift behind the page. Use it for calm sign-in pages and landing heroes.", keywords: ["blob", "blur", "background", "drift"], choices: [range("count", "Number of blobs", 2, 5, 1, "", 3), range("speed", "Drift time", 10, 60, 5, "s", 30), color("tint", "Tint", "#3b5bdb")], motion: "stops" },
  { id: "sunburst-rays", name: "Sunburst Rays", short: "Rays from a centre", scope: "B", added: true, about: "Light rays spread from one point behind a title or product. Use it for launches, prizes and focus.", keywords: ["sunburst", "conic", "rays", "burst"], choices: [range("rays", "Number of rays", 8, 36, 4, "", 16), color("ray", "Ray colour", "#f2b01e"), select("spin", "Spin", [["off", "Off"], ["slow", "Slow"]], "off")], motion: "stops" },
  { id: "wavy-divider", name: "Wavy Divider", short: "Curved section edge", scope: "P", added: true, about: "Sections meet along a wave, curve or zigzag instead of a straight line. Use it between page bands.", keywords: ["divider", "wave", "section", "edge"], choices: [select("shape", "Shape", [["wave", "Wave"], ["curve", "Curve"], ["zigzag", "Zigzag"], ["slant", "Slant"]], "wave"), range("height", "Height", 24, 120, 8, "px", 48)] },
];

const data: Row[] = [
  { id: "sparkline-bars", name: "Sparkline Bars", short: "Tiny trend bars", scope: "B", added: true, about: "A small row of bars or a line beside a number shows the trend. Use it in tables and stat cards.", keywords: ["sparkline", "bars", "trend", "chart"], choices: [select("type", "Type", [["bars", "Bars"], ["line", "Line"]], "bars"), color("mark", "Mark colour", "#3b5bdb"), range("height", "Height", 16, 48, 4, "px", 28)], motion: "reduces" },
  { id: "progress-ring", name: "Progress Ring", short: "Circular progress", scope: "B", added: true, about: "A ring fills to a percentage with the number in the middle. Use it for goals, uploads and scores.", keywords: ["ring", "progress", "conic", "percent"], choices: [range("thickness", "Thickness", 4, 16, 2, "px", 8), color("ring", "Ring colour", "#3b5bdb"), select("cap", "Ends", [["round", "Round"], ["butt", "Flat"]], "round")], motion: "reduces" },
  { id: "stat-trend-card", name: "Stat Trend Card", short: "Number with up/down", scope: "B", added: true, about: "A big number with a small up or down arrow and percent, in green or red plus a symbol. Use it on dashboards.", keywords: ["stat", "kpi", "trend", "card"], choices: [select("tone", "Tone", [["colour", "Green and red"], ["mono", "One colour"]], "colour"), select("arrow", "Arrow", [["triangle", "Triangle"], ["arrow", "Arrow"]], "triangle")] },
  { id: "sticky-table-head", name: "Sticky Table Head", short: "Header stays, rows stripe", scope: "A", added: true, about: "A table keeps its header and first column pinned while it scrolls, with soft row stripes and a hover row. Use it for long tables.", keywords: ["table", "sticky", "zebra", "rows"], choices: [select("stripes", "Row stripes", [["none", "None"], ["soft", "Soft"], ["strong", "Strong"]], "soft"), select("pin", "Pinned", [["header", "Header only"], ["both", "Header and first column"]], "header")] },
  { id: "timeline-rail", name: "Timeline Rail", short: "Events on a line", scope: "B", added: true, about: "Events sit along a vertical line with dots and dates. Use it for history, order status and changelogs.", keywords: ["timeline", "rail", "steps", "history"], choices: [select("side", "Side", [["left", "All on the left"], ["alternate", "Alternating"]], "left"), color("line", "Line colour", "#8a8f98")] },
];

export const STYLES: readonly StyleEntry[] = [
  ...make("basics", basics),
  ...make("visual", visual),
  ...make("lighting", lighting),
  ...make("animation", animation),
  ...make("mouse", mouse),
  ...make("scrolling", scrolling),
  ...make("typography", typography),
  ...make("layout", layout),
  ...make("ux", ux),
  ...make("backgrounds", backgrounds),
  ...make("data", data),
];

const BY_ID = new Map(STYLES.map((s) => [s.id, s] as const));

export function styleById(id: string): StyleEntry | undefined {
  return BY_ID.get(id);
}

export function stylesIn(category: CategoryId): readonly StyleEntry[] {
  return STYLES.filter((s) => s.category === category);
}
