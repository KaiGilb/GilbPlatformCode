// The words, limits and small shared facts of the file viewer's door (FileView.tsx and the parts it is made of).
import type { FrameFailKind } from "@kaigilb/gilbplatformcode-sealed-frame";
import { SVG_OTHER_FONT, SVG_PARTS_NOT_SHOWN, SVG_SLOW, SVG_TOO_BIG, SVG_UNREADABLE } from "@kaigilb/gilbplatformcode-svg-note";
import type { ViewKind } from "./kind";

export const CANNOT = "The app can't show this file yet.";
export const TOO_BIG = "This file is too big to show here.";
export const PICTURE_TOO_BIG = SVG_TOO_BIG;
/** The line above an SVG whose file holds something resvg does not draw (a foreignObject, an animation, a script). */
export const SVG_NOTE = SVG_PARTS_NOT_SHOWN;
export const SVG_FONT_NOTE = SVG_OTHER_FONT;
/** An SVG over this is not sent to the frame (the number lives in lib/fileview/svgSize.ts: the frame's worker checks the same one). */
export { SVG_MAX_BYTES } from "@kaigilb/gilbplatformcode-svg-xml-kit";
/** The file is listed with no bytes: nothing is fetched. */
export const EMPTY = "This file is empty.";
/** The door answered, but with no bytes for a file that is listed larger. */
export const UNREADABLE = "The app can't read this file.";
/** A note over this is shown as plain text instead (the frame's parser would be slow on it). */
export const MARKDOWN_FRAME_MAX_BYTES = 2 * 1024 * 1024;
/** Typing in Find waits this long before the search runs. */
export const FIND_DEBOUNCE_MS = 200;
/** A page or slide asked for counts as the place for this long, or until the frame says it is there. */
export const ASKED_PAGE_MS = 2000;

/** What a document viewer's own errors say (the others use FRAME_WORDS). */
export const OWN_WORDS: Record<"svg" | "pdf" | "word" | "excel" | "powerpoint", Partial<Record<FrameFailKind, string>>> = {
  svg: {
    slow: SVG_SLOW,
    unreadable: SVG_UNREADABLE,
    failed: SVG_UNREADABLE,
    "too-big": SVG_TOO_BIG,
  },
  pdf: {
    locked: "This PDF is locked with a password.",
    unreadable: "The app can't read this PDF.",
  },
  word: {
    locked: "This document is locked with a password.",
    unreadable: "The app can't read this document.",
    "too-big": "This document is too big to show here.",
  },
  excel: {
    locked: "This workbook is locked with a password.",
    unreadable: "The app can't read this workbook.",
    "too-big": "This workbook is too big to show here.",
  },
  powerpoint: {
    locked: "This presentation is locked with a password.",
    unreadable: "The app can't read this presentation.",
    "too-big": "This presentation is too big to show here.",
  },
};

export const FRAME_WORDS: Record<FrameFailKind, string> = {
  slow: "This file takes too long to show.",
  broken: "The app can't show this file.",
  failed: "The app can't show this file.",
  unreadable: "The app can't show this file.",
  locked: "This file is locked, so the app can't show it.",
  "too-big": TOO_BIG,
  updated: "The app has been updated. Reload the page.",
};

/** The kinds shown by a sealed frame that is a document viewer (a page, sheet or slide count). */
export const FRAME_DOC_KINDS: ReadonlySet<ViewKind> = new Set<ViewKind>(["pdf", "word", "excel", "powerpoint"]);
/** Every kind shown by a sealed frame. */
export const FRAME_KINDS: ReadonlySet<ViewKind> = new Set<ViewKind>(["markdown", "svg", "pdf", "word", "excel", "powerpoint"]);

/** Long addresses keep their start and end; the full address stays in the title. */
export function middleTruncate(text: string, max = 64): string {
  if (text.length <= max) return text;
  const tail = Math.floor((max - 1) / 3);
  return `${text.slice(0, max - 1 - tail)}…${text.slice(text.length - tail)}`;
}

export async function bytesOf(blob: Blob): Promise<ArrayBuffer> {
  if (typeof blob.arrayBuffer === "function") return blob.arrayBuffer();
  return new Response(blob).arrayBuffer();
}

export const num = (v: unknown): number | null => (typeof v === "number" ? v : null);
