import { WADA_PALETTE_COUNT, listCatalogues } from "../catalogue/index";
import { FONT_CATALOGUE } from "./fonts";
import { BUTTONS, WINDOWS } from "./tabs";

export type StudioSectionId = "palettes" | "seed" | "many" | "website" | "fonts" | "buttons" | "windows" | "logo" | "save";
export type StudioGroupId = "colours" | "parts" | "finish";
export interface StudioSection {
  id: StudioSectionId;
  label: string;
  group: StudioGroupId;
  /** Set only where the section holds a list to count. */
  count?: number;
  /** One line, under 60 characters. */
  help: string;
}

export const STUDIO_GROUPS: readonly { id: StudioGroupId; label: string }[] = [
  { id: "colours", label: "Colours" },
  { id: "parts", label: "Parts" },
  { id: "finish", label: "Finish" },
];

/** The sections for a host that lays the Studio out itself. "From website" is listed only when `website` is true. */
export function studioSections(opts: { includeWada: boolean; website: boolean }): StudioSection[] {
  const palettes = listCatalogues().reduce((n, c) => n + c.palettes.length, 0) + (opts.includeWada ? WADA_PALETTE_COUNT : 0);
  const all: (StudioSection | null)[] = [
    { id: "palettes", label: "Palettes", group: "colours", count: palettes, help: "Ready-made colour sets. Arrow keys preview." },
    { id: "seed", label: "One colour", group: "colours", help: "Pick one colour; the rest follow from it." },
    { id: "many", label: "Many colours", group: "colours", help: "Type every colour yourself." },
    opts.website ? { id: "website", label: "From website", group: "colours", help: "Read the colours of a website you name." } : null,
    { id: "fonts", label: "Fonts", group: "parts", count: FONT_CATALOGUE.length, help: "Headings, text and code fonts." },
    { id: "buttons", label: "Buttons", group: "parts", count: BUTTONS.length, help: "Shape and weight of the buttons." },
    { id: "windows", label: "Windows", group: "parts", count: WINDOWS.length, help: "Corners, shadows and glass of windows." },
    { id: "logo", label: "Logo", group: "parts", help: "Upload your logo and mark." },
    { id: "save", label: "Check & export", group: "finish", help: "Contrast check, light or dark, download." },
  ];
  return all.filter((s): s is StudioSection => s !== null);
}
