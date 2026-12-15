/** Not shown this long after start (visible time only). */
export const START_LIMIT_MS = 30_000;
/** No beat this long after ready (visible time only). */
export const BEAT_LIMIT_MS = 10_000;
/** More messages than this in one second and the frame is removed. */
export const FLOOD_LIMIT = 200;
/** A frame that never says ready within this is given up on (visible time only). */
export const READY_LIMIT_MS = 30_000;
export const TICK_MS = 500;
/** More `need` messages than this from one frame are ignored (a PDF needs a few dozen files at most). */
export const NEED_LIMIT = 600;
