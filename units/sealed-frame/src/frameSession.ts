// What the app does for one sealed frame, apart from React: the messages it believes, the files it hands over, and the watchdog on the
// frame's start and heartbeat. SealedFrame.tsx makes one session per (viewer, file bytes) and wires it to the iframe.
import { copyLoaded, FrameStaleError, loadFrame, loadLazyAsset, type LoadedFrame } from "./frameLoader";
import { readFrameMessage, type AppMessage, type FrameState } from "./frameProtocol";
import { BEAT_LIMIT_MS, FLOOD_LIMIT, NEED_LIMIT, READY_LIMIT_MS, START_LIMIT_MS, TICK_MS } from "./frameLimits";
import { readTheme } from "./frameTheme";

export type FrameFailKind = "slow" | "broken" | "updated" | "unreadable" | "locked" | "too-big" | "failed";

/** What the parent wants told or asked; read through a ref, because the parent's callbacks change on every render. */
export type FrameCallbacks = {
  load?: (viewer: string) => Promise<LoadedFrame>;
  onShown?: (state?: FrameState) => void;
  onState?: (state: FrameState) => void;
  /** One of the viewer's own files by name (a cmap, a font); null when it has none of that name. */
  loadAsset?: (viewer: string, name: string) => Promise<ArrayBuffer | null>;
  onLink?: (url: string) => void;
  onEsc?: () => void;
  onWantFind?: () => void;
  onWantDownload?: () => void;
};

export type SessionEnv = {
  viewer: string;
  bytes: Blob;
  name: string;
  /** The iframe's window, read when a message arrives (it is null once the frame is gone). */
  frameWindow: () => Window | null;
  cb: { current: FrameCallbacks };
  fail: (kind: FrameFailKind) => void;
  post: (m: AppMessage, transfer?: Transferable[]) => void;
};

type FrameMessage = NonNullable<ReturnType<typeof readFrameMessage>>;

/** The counters of one session. `dead` is set by SealedFrame's `fail` and by its cleanup. */
export type SessionState = {
  dead: boolean;
  started: boolean;
  shown: boolean;
  gotReady: boolean;
  needs: number;
  visibleSinceStart: number;
  visibleSinceBeat: number;
  visibleSinceMount: number;
  windowStart: number;
  inWindow: number;
  lastTick: number;
  lastTheme: string;
};

export function newSessionState(): SessionState {
  return {
    dead: false, started: false, shown: false, gotReady: false, needs: 0,
    visibleSinceStart: 0, visibleSinceBeat: 0, visibleSinceMount: 0,
    windowStart: Date.now(), inWindow: 0, lastTick: Date.now(), lastTheme: "",
  };
}

/** A poster to the frame: a frame that is gone gets nothing. */
export function postTo(el: { contentWindow: Window | null }): SessionEnv["post"] {
  return (m, transfer) => {
    try {
      el.contentWindow?.postMessage(m, "*", transfer ?? []);
    } catch {
      /* a frame that is gone gets nothing */
    }
  };
}

async function bytesOf(blob: Blob): Promise<ArrayBuffer> {
  if (typeof blob.arrayBuffer === "function") return blob.arrayBuffer();
  return new Response(blob).arrayBuffer();
}

/** Sends the theme when it changed since the last time. */
export function sendTheme(env: SessionEnv, st: SessionState): void {
  const theme = readTheme();
  const text = JSON.stringify(theme);
  if (text === st.lastTheme) return;
  st.lastTheme = text;
  env.post({ type: "theme", theme });
}

/** The loader: the viewer's code and the file go to the frame, as bytes, once it has said ready. */
async function begin(env: SessionEnv, st: SessionState): Promise<void> {
  try {
    const loaded = copyLoaded(await (env.cb.current.load ?? loadFrame)(env.viewer));
    const file = await bytesOf(env.bytes);
    if (st.dead) return;
    st.started = true;
    st.visibleSinceStart = 0;
    st.lastTheme = JSON.stringify(readTheme());
    env.post(
      { type: "start", js: loaded.js, assets: loaded.assets, file, name: env.name, theme: JSON.parse(st.lastTheme) },
      [loaded.js, ...Object.values(loaded.assets), file],
    );
  } catch (e) {
    env.fail(e instanceof FrameStaleError ? "updated" : "broken");
  }
}

/** A name that is not in the viewer's fixed list gets "missing" (so the viewer never waits), never a file. */
async function answerNeed(env: SessionEnv, st: SessionState, wanted: string): Promise<void> {
  let bytes: ArrayBuffer | null = null;
  try {
    bytes = await (env.cb.current.loadAsset ?? loadLazyAsset)(env.viewer, wanted);
  } catch {
    bytes = null;
  }
  if (st.dead) return;
  if (bytes) env.post({ type: "asset", name: wanted, bytes }, [bytes]);
  else env.post({ type: "asset", name: wanted, missing: true });
}

function onReady(env: SessionEnv, st: SessionState): void {
  if (st.gotReady) return;
  st.gotReady = true;
  st.visibleSinceBeat = 0;
  void begin(env, st);
}

function onNeed(env: SessionEnv, st: SessionState, wanted: string): void {
  if (!st.started || ++st.needs > NEED_LIMIT) return;
  void answerNeed(env, st, wanted);
}

/** What each message from the frame does. Only what readFrameMessage accepted gets here. */
function handleMessage(env: SessionEnv, st: SessionState, m: FrameMessage): void {
  const cb = env.cb.current;
  switch (m.type) {
    case "ready":
      return onReady(env, st);
    case "beat":
      st.visibleSinceBeat = 0;
      return;
    case "shown":
      st.shown = true;
      cb.onShown?.(m.state);
      return;
    case "state":
      cb.onState?.(m.state);
      return;
    case "link":
      cb.onLink?.(m.url);
      return;
    case "esc":
      cb.onEsc?.();
      return;
    case "wantFind":
      cb.onWantFind?.();
      return;
    case "wantDownload":
      cb.onWantDownload?.();
      return;
    case "need":
      return onNeed(env, st, m.name);
    case "error":
      env.fail(m.code);
      return;
  }
}

/** True when this message is one too many in its second (the frame is then removed). */
function flooded(st: SessionState): boolean {
  const now = Date.now();
  if (now - st.windowStart >= 1000) {
    st.windowStart = now;
    st.inWindow = 0;
  }
  return ++st.inWindow > FLOOD_LIMIT;
}

/** A message from the window: only the frame's own, within the flood limit, and only what readFrameMessage accepts. */
export function onFrameMessage(env: SessionEnv, st: SessionState, e: MessageEvent): void {
  if (st.dead || e.source !== env.frameWindow() || e.source === null) return;
  if (flooded(st)) {
    env.fail("broken");
    return;
  }
  const m = readFrameMessage(e.data);
  if (m) handleMessage(env, st, m);
}

/** The watchdog. Only time the person could see counts: a hidden tab's timers are slow and would blame the frame for it. */
export function watchdogTick(env: SessionEnv, st: SessionState): void {
  const now = Date.now();
  const delta = Math.min(now - st.lastTick, TICK_MS * 2);
  st.lastTick = now;
  if (st.dead || document.visibilityState === "hidden") return;
  st.visibleSinceMount += delta;
  if (!st.gotReady) {
    if (st.visibleSinceMount > READY_LIMIT_MS) env.fail("broken");
    return;
  }
  st.visibleSinceBeat += delta;
  if (st.visibleSinceBeat > BEAT_LIMIT_MS) {
    env.fail("slow");
    return;
  }
  if (st.started && !st.shown) {
    st.visibleSinceStart += delta;
    if (st.visibleSinceStart > START_LIMIT_MS) env.fail("slow");
  }
}
