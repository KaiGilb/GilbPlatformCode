import { STYLES } from "./catalogue";
import type { StyleEntry } from "./types";

/** Entries whose name, short, about or keywords contain every word of the query (case-insensitive), in catalogue order. */
export function searchStyles(query: string): readonly StyleEntry[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return STYLES;
  return STYLES.filter((s) => {
    const hay = [s.name, s.short, s.about, ...s.keywords].join(" ").toLowerCase();
    return words.every((w) => hay.includes(w));
  });
}
