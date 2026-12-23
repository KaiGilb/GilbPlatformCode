/**
 * The pure parts of the viewer: how a gesture is read, the zoom and pan arithmetic, and which file of a
 * picture is the largest. No page writes, so every rule is tested without a browser.
 */

/** How much one press of + or - or a zoom button changes the scale. */
export const ZOOM_STEP = 1.5;
/** The scale a click or a double tap zooms to. */
export const TAP_ZOOM = 2.5;
export const MAX_ZOOM = 4;

export const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));

/** A value held within bounds that gives a little past them. */
export const rubber = (n: number, lo: number, hi: number, give = 0.3) =>
  n < lo ? lo + (n - lo) * give : n > hi ? hi + (n - hi) * give : n;

/**
 * Reads a finished one-finger movement at fit size. Mostly sideways: -1 previous, 1 next. Mostly down:
 * "close". Anything else: 0. A quick flick counts although it is short.
 */
export function readSwipe(dx: number, dy: number, ms: number): -1 | 0 | 1 | "close" {
  const ax = Math.abs(dx);
  const ay = Math.abs(dy);
  const flick = (d: number) => d > 20 && d / Math.max(ms, 1) > 0.4;
  if (ax > ay * 1.2 && (ax >= 70 || flick(ax))) return dx < 0 ? 1 : -1;
  if (dy > ax * 1.2 && (dy >= 90 || flick(dy))) return "close";
  return 0;
}

/** The furthest the pan can go each way for a box w by h at `scale` inside a screen bw by bh. */
export const panLimit = (scale: number, w: number, h: number, bw: number, bh: number) => ({
  x: Math.max(0, (w * scale - bw) / 2),
  y: Math.max(0, (h * scale - bh) / 2),
});

/**
 * The pan after zooming from `scale` to `next` around a point at offset (ox, oy) from the picture's
 * centre, so that the spot under the point stays under it.
 */
export function zoomAround(scale: number, tx: number, ty: number, next: number, ox: number, oy: number) {
  const k = next / scale;
  return { scale: next, tx: ox - (ox - tx) * k, ty: oy - (oy - ty) * k };
}

/** The candidates of a srcset that carry a width or density. */
export function parseSrcset(srcset: string): { url: string; width: number }[] {
  return [...srcset.matchAll(/([^\s,]\S*)\s+(\d+(?:\.\d+)?)[wx]/g)].map((m) => ({ url: m[1]!, width: Number(m[2]) }));
}

const absolute = (url: string, base: string) => {
  try {
    return new URL(url, base).href;
  } catch {
    return url;
  }
};

/**
 * The largest file of the type the browser is already using: in a `<picture>`, the list that holds the
 * file on the page is that type's. A picture not loaded yet takes the first list whose media matches.
 */
export function largestOf(img: HTMLImageElement): { url: string; width: number } | undefined {
  const parent = img.parentElement;
  const sources = parent?.tagName === "PICTURE" ? [...parent.querySelectorAll("source")] : [];
  const lists = [...sources, img].map((el) => ({ media: el.getAttribute("media"), list: parseSrcset(el.getAttribute("srcset") ?? "") }));
  const used = img.currentSrc;
  const fits = lists.filter((l) => l.list.length && (!l.media || window.matchMedia?.(l.media).matches));
  const own = fits.find((l) => l.list.some((c) => absolute(c.url, img.baseURI) === used)) ?? (used && !sources.length ? undefined : fits[0]);
  return own?.list.reduce((a, b) => (b.width > a.width ? b : a));
}
