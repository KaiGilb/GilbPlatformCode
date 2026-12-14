// The messages between the app and a sealed viewer frame. Everything the frame sends is untrusted,
// so the app reads it only through readFrameMessage: an unknown type, a wrong field type or a
// string over its limit gives null, and it never throws.

/** "slow": the viewer stopped a drawing that ran past its time limit (the SVG viewer). */
export type FrameErrorCode = "unreadable" | "locked" | "too-big" | "failed" | "slow";
export type FrameStateValue = number | boolean | string;
export type FrameState = Record<string, FrameStateValue>;

/** App to frame. */
export type StartMessage = {
  type: "start";
  js: ArrayBuffer;
  assets: Record<string, ArrayBuffer>;
  file: ArrayBuffer;
  name: string;
  theme: Record<string, string>;
};
export type ThemeMessage = { type: "theme"; theme: Record<string, string> };
export type CmdMessage = { type: "cmd"; name: string; value?: number | string | boolean };
/** The answer to a frame's `need`: the file's bytes, or `missing` when the app has no file of that name. */
export type AssetMessage = { type: "asset"; name: string; bytes?: ArrayBuffer; missing?: true };
export type AppMessage = StartMessage | ThemeMessage | CmdMessage | AssetMessage;

/** Frame to app. */
export type FrameMessage =
  | { type: "ready" }
  | { type: "shown"; state?: FrameState }
  | { type: "state"; state: FrameState }
  | { type: "error"; code: FrameErrorCode }
  | { type: "link"; url: string }
  | { type: "beat" }
  | { type: "esc" }
  /** The frame asks for one of the viewer's own files (a cmap, a font), by name. */
  | { type: "need"; name: string }
  /** The person pressed the find key inside the frame: the app opens its Find box. */
  | { type: "wantFind" }
  /** The person pressed the Download button the frame shows in its own line (a sheet too big to show): the app downloads the file. */
  | { type: "wantDownload" };

export const MAX_STATE_KEYS = 24;
export const MAX_STATE_KEY_CHARS = 40;
export const MAX_STATE_STRING = 200;
export const MAX_LINK_CHARS = 2000;
/** A viewer file's name: letters, digits, dot, dash, underscore; never a path. */
export const ASSET_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/;
const ERROR_CODES: ReadonlySet<string> = new Set(["unreadable", "locked", "too-big", "failed", "slow"]);

/** True when the value is one a state may hold: a finite number, a string of reasonable length, or a boolean. */
function stateValueOk(v: unknown): boolean {
  if (typeof v === "number") return Number.isFinite(v);
  if (typeof v === "string") return v.length <= MAX_STATE_STRING;
  return typeof v === "boolean";
}

function readState(value: unknown): FrameState | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  if (Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null) return null;
  const keys = Object.keys(value);
  if (keys.length > MAX_STATE_KEYS) return null;
  const out: FrameState = {};
  for (const key of keys) {
    if (key.length === 0 || key.length > MAX_STATE_KEY_CHARS || key === "__proto__") return null;
    const v = (value as Record<string, unknown>)[key];
    if (!stateValueOk(v)) return null;
    out[key] = v as FrameStateValue;
  }
  return out;
}

const readNeed = (m: Record<string, unknown>): FrameMessage | null =>
  typeof m.name === "string" && ASSET_NAME.test(m.name) ? { type: "need", name: m.name } : null;

function readShown(m: Record<string, unknown>): FrameMessage | null {
  if (m.state === undefined) return { type: "shown" };
  const state = readState(m.state);
  return state ? { type: "shown", state } : null;
}

function readStateMessage(m: Record<string, unknown>): FrameMessage | null {
  const state = readState(m.state);
  return state ? { type: "state", state } : null;
}

const readError = (m: Record<string, unknown>): FrameMessage | null =>
  typeof m.code === "string" && ERROR_CODES.has(m.code) ? { type: "error", code: m.code as FrameErrorCode } : null;

const readLink = (m: Record<string, unknown>): FrameMessage | null =>
  typeof m.url === "string" && m.url.length > 0 && m.url.length <= MAX_LINK_CHARS ? { type: "link", url: m.url } : null;

/** The one reader of a frame's message. Null for anything that is not exactly one of ours. */
export function readFrameMessage(data: unknown): FrameMessage | null {
  try {
    if (typeof data !== "object" || data === null || Array.isArray(data)) return null;
    const m = data as Record<string, unknown>;
    switch (m.type) {
      case "ready":
      case "beat":
      case "esc":
      case "wantFind":
      case "wantDownload":
        return { type: m.type };
      case "need":
        return readNeed(m);
      case "shown":
        return readShown(m);
      case "state":
        return readStateMessage(m);
      case "error":
        return readError(m);
      case "link":
        return readLink(m);
      default:
        return null;
    }
  } catch {
    return null;
  }
}

/** A link the person may be offered: http, https or mailto only, never with a name and password in it. */
export function safeLink(url: string): string | null {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:" && parsed.protocol !== "mailto:") return null;
  if (parsed.username || parsed.password) return null;
  return parsed.href;
}
