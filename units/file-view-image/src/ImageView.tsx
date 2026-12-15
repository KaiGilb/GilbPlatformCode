import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type RefObject } from "react";

/**
 * A picture from a `blob:` URL in an `<img>` only (an SVG never runs scripts there). The MIME is
 * ours, set by the caller, never the file's own claim. `scale` is null for fit, else a multiple of
 * the picture's own pixels; a click on the picture asks the caller to toggle fit and actual size,
 * and a drag (mouse or one finger) moves a picture that is larger than the box.
 */
/** A picture that has not decoded in this long is given up on. */
const DECODE_LIMIT_MS = 20_000;
/** A press that moves less than this is a click, not a drag. */
const DRAG_SLOP_PX = 4;

/** The picture's `blob:` URL, made and revoked in one effect so a double-run in development never leaves a dead URL. */
function useBlobUrl(blob: Blob): string | null {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    const made = URL.createObjectURL(blob);
    setUrl(made);
    return () => URL.revokeObjectURL(made);
  }, [blob]);
  return url;
}

/** The picture is decoded (off the page's thread, where the browser can) before it is put in the box; the box says Opening… until then. */
function useDecoded(url: string | null, onUndecodable: () => void): boolean {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    setReady(false);
    if (!url) return undefined;
    const probe = new Image();
    probe.src = url;
    if (typeof probe.decode !== "function") {
      setReady(true);
      return undefined;
    }
    let live = true;
    const give = () => {
      if (live) onUndecodable();
    };
    const timer = setTimeout(() => {
      give();
      live = false;
    }, DECODE_LIMIT_MS);
    probe.decode().then(
      () => {
        clearTimeout(timer);
        if (live) setReady(true);
      },
      () => {
        clearTimeout(timer);
        give();
      },
    );
    return () => {
      live = false;
      clearTimeout(timer);
    };
    // onUndecodable is a new function each render; the decode is about this URL only.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [url]);
  return ready;
}

/** The scale the picture is shown at in fit (shown width over its own width), so zoom steps start from what the person sees. */
function useFitReport(img: RefObject<HTMLImageElement | null>, on: boolean, natural: number | null, onFit?: (scale: number) => void) {
  useEffect(() => {
    const el = img.current;
    if (!on || !el || !natural || !onFit) return undefined;
    const report = () => {
      const shown = el.getBoundingClientRect().width;
      if (shown > 0) onFit(shown / natural);
    };
    report();
    if (typeof ResizeObserver === "undefined") return undefined;
    const ro = new ResizeObserver(report);
    ro.observe(el);
    return () => ro.disconnect();
  }, [on, natural, onFit, img]);
}

/** Drag to move a picture that is larger than the box: the box scrolls with the pointer. A drag is not a click. */
function useDragPan(box: RefObject<HTMLDivElement | null>, enabled: boolean) {
  const start = useRef<{ x: number; y: number; left: number; top: number } | null>(null);
  const dragged = useRef(false);
  const end = () => {
    start.current = null;
  };
  return {
    wasDrag: () => dragged.current,
    handlers: {
      onPointerDown: (e: ReactPointerEvent<HTMLDivElement>) => {
        const el = box.current;
        if (!enabled || !el || e.button !== 0) return;
        start.current = { x: e.clientX, y: e.clientY, left: el.scrollLeft, top: el.scrollTop };
        dragged.current = false;
      },
      onPointerMove: (e: ReactPointerEvent<HTMLDivElement>) => {
        const s = start.current;
        const el = box.current;
        if (!s || !el) return;
        const dx = e.clientX - s.x;
        const dy = e.clientY - s.y;
        if (!dragged.current && Math.abs(dx) + Math.abs(dy) > DRAG_SLOP_PX) {
          dragged.current = true;
          // Only a real drag takes the pointer (a plain click must still reach the picture), so it goes on when the pointer leaves the box.
          el.setPointerCapture?.(e.pointerId);
        }
        el.scrollLeft = s.left - dx;
        el.scrollTop = s.top - dy;
      },
      onPointerUp: end,
      onPointerCancel: end,
    },
  };
}

type Props = {
  blob: Blob;
  alt: string;
  scale: number | null;
  onToggle: () => void;
  onNatural: (w: number) => void;
  /** The scale the picture is shown at in fit, so zoom steps start from what the person sees. */
  onFit?: (scale: number) => void;
  onUndecodable: () => void;
};

export default function ImageView({ blob, alt, scale, onToggle, onNatural, onFit, onUndecodable }: Props) {
  const url = useBlobUrl(blob);
  const ready = useDecoded(url, onUndecodable);
  const [natural, setNatural] = useState<number | null>(null);
  const img = useRef<HTMLImageElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const fit = scale === null;
  useFitReport(img, fit, natural, onFit);
  const pan = useDragPan(box, !fit);
  if (!url) return null;
  if (!ready) return <p className="p-3 text-[13px] text-[var(--ink-soft)]" role="status">Opening…</p>;

  return (
    <div
      ref={box}
      className={"h-full w-full " + (fit ? "flex items-center justify-center overflow-hidden p-2" : "overflow-auto p-2 touch-none")}
      data-testid="file-view-image"
      {...pan.handlers}
    >
      <img
        ref={img}
        src={url}
        alt={alt}
        data-size={fit ? "fit" : "actual"}
        // A press and move on the picture is the person moving it, never the browser's own drag of an image.
        onDragStart={(e) => e.preventDefault()}
        onClick={() => !pan.wasDrag() && onToggle()}
        onLoad={(e) => {
          const w = e.currentTarget.naturalWidth;
          setNatural(w);
          onNatural(w);
        }}
        onError={onUndecodable}
        style={!fit && natural ? { width: natural * scale, maxWidth: "none", maxHeight: "none" } : undefined}
        className={fit ? "max-w-full max-h-full w-auto h-auto object-contain cursor-zoom-in" : "block cursor-grab active:cursor-grabbing select-none"}
      />
    </div>
  );
}
