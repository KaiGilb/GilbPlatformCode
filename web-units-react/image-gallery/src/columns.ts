/**
 * Which picture starts each column of `masonry`. The pictures keep their order: each column takes the next
 * run of them, so there is always at least one in every column. The runs are chosen so that the tallest
 * column is as low as it can be, from the pictures' sizes where given. A pure function of its input.
 */
import type { GalleryImage } from "./types";

/** A picture's height for a column one wide. Without a size it counts as 3 by 2; a caption adds a little. */
function weight({ width, height, caption }: GalleryImage) {
  return (width && height ? height / width : 2 / 3) + (caption ? 0.12 : 0);
}

/** The positions that start a new column, for this many columns (never more than there are pictures). */
export function columnStarts(images: GalleryImage[], columns: number): number[] {
  const n = images.length;
  const k = Math.min(columns, n);
  if (k < 2) return [];
  const sum = [0];
  for (const image of images) sum.push(sum[sum.length - 1]! + weight(image));
  // best[i]: the lowest tallest column, and the sum of squares to settle ties, for the first i pictures.
  let best = sum.map((s) => ({ max: s, sq: s * s, starts: [] as number[] }));
  for (let c = 2; c <= k; c++) {
    best = best.map((_, i) => {
      let pick = { max: Infinity, sq: Infinity, starts: [] as number[] };
      for (let from = c - 1; from < i; from++) {
        const left = best[from]!;
        const run = sum[i]! - sum[from]!;
        const max = Math.max(left.max, run);
        const sq = left.sq + run * run;
        if (max < pick.max - 1e-9 || (max < pick.max + 1e-9 && sq < pick.sq)) pick = { max, sq, starts: [...left.starts, from] };
      }
      return pick;
    });
  }
  return best[n]!.starts;
}
