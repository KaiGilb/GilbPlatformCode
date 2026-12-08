import type { CategoryId, PreviewMap } from "../types";

/** The live previews of one category. Only "visual" exists so far; the others give an empty map. One literal dynamic import per category, so a bundler splits them. */
export async function loadPreviews(category: CategoryId): Promise<PreviewMap> {
  switch (category) {
    case "visual":
      return (await import("./visual")).visualPreviews;
    default:
      return {};
  }
}
