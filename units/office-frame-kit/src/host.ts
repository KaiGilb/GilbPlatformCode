// What every Office viewer (Word now, Excel and PowerPoint next) shares: the host the frame's bootstrap hands in, how a library's error becomes one of the
// app's error codes, the zoom steps, and the state the app shows in its toolbar.
export type Send = (m: Record<string, unknown>) => void;
export type OfficeHost = {
  file: ArrayBuffer;
  name: string;
  root: HTMLElement;
  send: Send;
  assets: Record<string, ArrayBuffer>;
  theme: Record<string, string>;
  onTheme: (f: (theme: Record<string, string>) => void) => void;
  onCmd: (f: (name: string, value?: number | string | boolean) => void) => void;
  need: (name: string) => Promise<ArrayBuffer | null>;
};

/** The first view fits the box's width but is never larger than this. */
export const FIT_MAX_SCALE = 1.5;
export const ZOOM_STEPS = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 2, 3, 4];
export const STATE_EVERY_MS = 100;

export type OfficeErrorCode = "locked" | "unreadable" | "too-big" | "failed";

/** The library's error code (or name) to the app's. Anything not recognised is "unreadable": the file, not the viewer, is what failed. */
export function classifyOfficeError(e: unknown): OfficeErrorCode {
  const code = typeof e === "object" && e !== null ? String((e as { code?: unknown }).code ?? "") : "";
  switch (code) {
    case "encrypted":
    case "invalid-password":
    case "unsupported-encryption":
      return "locked";
    case "ooxml-resource-limit":
    case "ooxml-decoded-image-limit":
    case "font-source-limit":
      return "too-big";
    default:
      return "unreadable";
  }
}

/** The next zoom step above or below `now`, or undefined at the end of the list. */
export function nextZoom(now: number, dir: number): number | undefined {
  return dir > 0 ? ZOOM_STEPS.find((z) => z > now + 0.001) : [...ZOOM_STEPS].reverse().find((z) => z < now - 0.001);
}

/** The scale the first view uses: the library's fit-width scale, never above FIT_MAX_SCALE. */
export function cappedFit(fitScale: number): number {
  return Math.min(fitScale, FIT_MAX_SCALE);
}
