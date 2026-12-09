import type { CategoryId, PreviewMap } from "../types";

type Loader = () => Promise<{ previews: PreviewMap }>;

/** One static map of every category file. A bundler splits each import; adding a preview never touches this file. */
const LOADERS: Readonly<Record<Exclude<CategoryId, "basics">, Loader>> = {
  visual: () => import("./visual"),
  lighting: () => import("./lighting"),
  animation: () => import("./animation"),
  mouse: () => import("./mouse"),
  scrolling: () => import("./scrolling"),
  typography: () => import("./typography"),
  layout: () => import("./layout"),
  ux: () => import("./ux"),
  backgrounds: () => import("./backgrounds"),
  data: () => import("./data"),
};

/** The live previews of one category, keyed by style id. The Basics have none (they go through style-runtime). */
export async function loadPreviews(category: CategoryId): Promise<PreviewMap> {
  if (category === "basics") return {};
  return (await LOADERS[category]()).previews;
}
