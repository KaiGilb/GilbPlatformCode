import { forwardRef, useEffect, useImperativeHandle, useMemo, useRef, useState } from "react";
import { frameHtml, newNonce } from "./frameHtml";
import type { AppMessage } from "./frameProtocol";
import { newSessionState, postTo, onFrameMessage, sendTheme, watchdogTick, type FrameCallbacks, type FrameFailKind, type SessionEnv } from "./frameSession";
import { TICK_MS } from "./frameLimits";

export type { FrameFailKind } from "./frameSession";
export { BEAT_LIMIT_MS, FLOOD_LIMIT, NEED_LIMIT, READY_LIMIT_MS, START_LIMIT_MS, TICK_MS } from "./frameLimits";
export { readTheme } from "./frameTheme";
export type SealedFrameHandle = { cmd: (name: string, value?: number | string | boolean) => void };

type Props = FrameCallbacks & {
  viewer: string;
  bytes: Blob;
  name: string;
  onFail: (kind: FrameFailKind) => void;
};

/**
 * The viewer's room: an iframe that is sandboxed (script only, no origin) and has a CSP that closes every address.
 * The viewer's code and the file arrive as bytes by postMessage. Nothing the frame says is believed beyond what
 * readFrameMessage accepts, and a frame that stalls, floods or navigates is removed.
 */
const SealedFrame = forwardRef<SealedFrameHandle, Props>(function SealedFrame(props, ref) {
  const { viewer, bytes, name } = props;
  // The callbacks change on every render of the parent; the frame must not, so they are read through a ref.
  const cb = useRef(props);
  cb.current = props;
  const frame = useRef<HTMLIFrameElement>(null);
  const html = useMemo(() => frameHtml(newNonce()), []);
  const [failed, setFailed] = useState(false);
  // Counted from the element's own onLoad (set when it is made), so the first load is never missed.
  const loads = useRef(0);
  const failNow = useRef<(kind: FrameFailKind) => void>(() => undefined);

  const post = useRef<(m: AppMessage, transfer?: Transferable[]) => void>(() => undefined);
  useImperativeHandle(ref, () => ({ cmd: (n, value) => post.current({ type: "cmd", name: n, value }) }), []);

  // Mounted once per (viewer, file bytes): a re-render, Full window or a new object for the same file does not run this again.
  useEffect(() => {
    const el = frame.current;
    if (!el) return;
    const st = newSessionState();
    const fail = (kind: FrameFailKind) => {
      if (st.dead) return;
      st.dead = true;
      setFailed(true);
      cb.current.onFail(kind);
    };
    failNow.current = fail;
    post.current = postTo(el);
    const env: SessionEnv = { viewer, bytes, name, frameWindow: () => el.contentWindow, cb, fail, post: (m, t) => post.current(m, t) };
    const onMessage = (e: MessageEvent) => onFrameMessage(env, st, e);
    const tick = () => watchdogTick(env, st);
    const theme = () => sendTheme(env, st);

    window.addEventListener("message", onMessage);
    const timer = window.setInterval(tick, TICK_MS);
    const observer = new MutationObserver(theme);
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme", "style", "class"] });
    return () => {
      st.dead = true;
      window.removeEventListener("message", onMessage);
      window.clearInterval(timer);
      observer.disconnect();
      post.current = () => undefined;
      failNow.current = () => undefined;
    };
  }, [viewer, bytes, name]);

  if (failed) return null;
  return (
    <iframe
      ref={frame}
      sandbox="allow-scripts"
      srcDoc={html}
      referrerPolicy="no-referrer"
      allow=""
      // The one load is the srcdoc itself; a second one means the frame navigated away.
      onLoad={() => {
        if (++loads.current > 1) failNow.current("broken");
      }}
      title={name}
      data-testid="sealed-frame"
      className="block h-full w-full border-0"
    />
  );
});

export default SealedFrame;
