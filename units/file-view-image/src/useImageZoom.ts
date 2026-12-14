import { useState } from "react";

export const ZOOM_STEPS = [0.25, 0.5, 0.75, 1, 1.5, 2, 3, 4];

/** A picture's zoom: null is fit; else a multiple of its own pixels. Steps start from what the person sees. */
export function useImageZoom() {
  const [scale, setScale] = useState<number | null>(null);
  const [natural, setNatural] = useState(0);
  const [fitScale, setFitScale] = useState<number | null>(null);
  const now = scale ?? fitScale ?? 1;
  const stepZoom = (dir: 1 | -1) => {
    const next = dir > 0 ? ZOOM_STEPS.find((z) => z > now + 0.001) : [...ZOOM_STEPS].reverse().find((z) => z < now - 0.001);
    if (next !== undefined) setScale(next);
  };
  return { scale, setScale, natural, setNatural, setFitScale, stepZoom, percent: Math.round(now * 100) };
}
export type ImageZoom = ReturnType<typeof useImageZoom>;
