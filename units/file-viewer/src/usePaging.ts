import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import type { FrameState, SealedFrameHandle } from "@kaigilb/gilbplatformcode-sealed-frame";
import { ASKED_PAGE_MS, num } from "./fileViewWords";

export type Paging = {
  /** The page (or slide) the person is at, or last asked for while the frame has not yet said it is there. */
  at: number | null;
  total: number | null;
  /** "Page 40 of 352", or none before the frame has said. */
  title: string | undefined;
  canPrev: boolean;
  canNext: boolean;
  step: (dir: 1 | -1) => void;
  go: (n: number) => void;
};

type Asked = { n: number; at: number };

/** The place last asked for: it stands in for the frame's until the frame says it is there, or for a short while. */
function useAsked(reported: number | null) {
  const [asked, setAsked] = useState<Asked | null>(null);
  const ref = useRef<Asked | null>(null);
  const ask = useCallback((a: Asked | null) => {
    ref.current = a;
    setAsked(a);
  }, []);
  useEffect(() => {
    if (asked && reported === asked.n) ask(null);
  }, [reported, asked, ask]);
  useEffect(() => {
    if (!asked) return undefined;
    const t = setTimeout(() => ask(null), ASKED_PAGE_MS);
    return () => clearTimeout(t);
  }, [asked, ask]);
  return { asked, ref, ask };
}

/**
 * Page and slide moves. Next and Previous count from the place last ASKED for, not from the last `state` the frame sent,
 * so a run of quick clicks lands where the clicks add up to (a frame reports back a beat later than the clicks arrive).
 */
export function usePaging(frame: RefObject<SealedFrameHandle | null>, state: FrameState | null, cmd: "page" | "slide", keys: { at: string; total: string; noun: "Page" | "Slide" }): Paging {
  const reported = num(state?.[keys.at]);
  const total = num(state?.[keys.total]);
  const { asked, ref, ask } = useAsked(reported);
  const here = (): number | null => (ref.current && Date.now() - ref.current.at < ASKED_PAGE_MS ? ref.current.n : reported);
  const go = (n: number) => {
    if (total === null || !Number.isFinite(n)) return;
    const to = Math.max(1, Math.min(total, Math.trunc(n)));
    ask({ n: to, at: Date.now() });
    frame.current?.cmd(cmd, to);
  };
  const at = asked ? asked.n : reported;
  const title = at !== null && total !== null && total > 0 ? `${keys.noun} ${at} of ${total}` : undefined;
  return { at, total, title, canPrev: at !== null && at > 1, canNext: at !== null && total !== null && at < total, step: (dir) => go((here() ?? 1) + dir), go };
}
