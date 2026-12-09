import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { RefObject } from "react";

/** Steps 0..n-1 every `ms`. With reduced motion it stays on `still`. */
export function useCycle(n: number, ms: number, reduced: boolean, still = 0, paused = false): number {
  const [i, setI] = useState(still);
  useEffect(() => {
    if (reduced) {
      setI(still);
      return;
    }
    if (paused) return;
    const t = setInterval(() => setI((v) => (v + 1) % n), ms);
    return () => clearInterval(t);
  }, [n, ms, reduced, still, paused]);
  return i;
}

/** A small box that scrolls itself back and forth. It rests while the pointer is over it (or after a touch), so the person can scroll by hand.
 *  With reduced motion it sits still at `still` (0 to 1 of its scroll range). */
export function useAutoScroll(ref: RefObject<HTMLElement | null>, reduced: boolean, still = 0.3, axis: "y" | "x" = "y", seconds = 9): void {
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const max = () => (axis === "y" ? el.scrollHeight - el.clientHeight : el.scrollWidth - el.clientWidth);
    const set = (v: number) => {
      if (axis === "y") el.scrollTop = v;
      else el.scrollLeft = v;
    };
    if (reduced || typeof requestAnimationFrame !== "function") {
      set(max() * still);
      return;
    }
    let raf = 0;
    let t0 = -1;
    let rest = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const hold = () => {
      rest = true;
      clearTimeout(timer);
    };
    const release = () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        rest = false;
        t0 = -1;
      }, 3000);
    };
    const loop = (now: number) => {
      if (t0 < 0) t0 = now;
      if (!rest) {
        const ph = (((now - t0) / 1000) % seconds) / seconds;
        const p = ph < 0.5 ? ph * 2 : (1 - ph) * 2;
        set(max() * (0.5 - 0.5 * Math.cos(p * Math.PI)));
      }
      raf = requestAnimationFrame(loop);
    };
    el.addEventListener("pointerenter", hold);
    el.addEventListener("pointerleave", release);
    el.addEventListener("touchstart", hold, { passive: true });
    raf = requestAnimationFrame(loop);
    return () => {
      cancelAnimationFrame(raf);
      clearTimeout(timer);
      el.removeEventListener("pointerenter", hold);
      el.removeEventListener("pointerleave", release);
      el.removeEventListener("touchstart", hold);
    };
  }, [ref, reduced, still, axis, seconds]);
}

/** A scene drawn at a fixed design size and shrunk to fit its frame. Returns the scale and the design height that fills the frame. */
export function useFit(designWidth: number): { ref: RefObject<HTMLDivElement | null>; scale: number; height: number } {
  const ref = useRef<HTMLDivElement>(null);
  const [box, setBox] = useState({ w: designWidth / 2, h: designWidth * 0.3 });
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => setBox({ w: el.clientWidth || designWidth / 2, h: el.clientHeight || designWidth * 0.3 });
    measure();
    if (typeof ResizeObserver !== "function") return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [designWidth]);
  const scale = Math.max(0.2, box.w / designWidth);
  return { ref, scale, height: box.h / scale };
}
