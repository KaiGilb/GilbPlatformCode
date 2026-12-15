import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { eventTargetInTopDialog, modalIsOpen } from "@kaigilb/gilbplatformcode-open-popups";
import { useSheetHistory } from "@kaigilb/gilbplatformcode-sheet-history";

/** Esc closes Full window, unless a dialog above it owns the key. */
function useEscToClose(full: boolean, closeFull: () => void) {
  useEffect(() => {
    if (!full) return undefined;
    const onKey = (e: KeyboardEvent) => {
      if (modalIsOpen() && !eventTargetInTopDialog(e.target)) return;
      if (e.key === "Escape") closeFull();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [full]);
}

/** The page does not scroll behind Full window; focus goes to Close, and comes back to the Full window button. */
function useFullFocus(full: boolean, closeButton: React.RefObject<HTMLButtonElement | null>, fullButton: React.RefObject<HTMLButtonElement | null>) {
  const wasFull = useRef(false);
  useEffect(() => {
    if (full) {
      const prev = document.body.style.overflow;
      document.body.style.overflow = "hidden";
      const id = requestAnimationFrame(() => closeButton.current?.focus());
      wasFull.current = true;
      return () => {
        document.body.style.overflow = prev;
        cancelAnimationFrame(id);
      };
    }
    if (wasFull.current) {
      wasFull.current = false;
      fullButton.current?.focus();
    }
    return undefined;
  }, [full, closeButton, fullButton]);
}

/** The browser's top layer puts Full window above any ancestor's transform or z-index. The element is the same one, so nothing re-mounts. */
function useTopLayer(full: boolean, section: React.RefObject<HTMLElement | null>) {
  useLayoutEffect(() => {
    const el = section.current;
    if (!full || !el || typeof el.showPopover !== "function") return undefined;
    el.setAttribute("popover", "manual");
    try {
      el.showPopover();
    } catch {
      el.removeAttribute("popover");
      return undefined;
    }
    return () => {
      try {
        el.hidePopover();
      } catch {
        /* already hidden */
      }
      el.removeAttribute("popover");
    };
  }, [full, section]);
}

/**
 * Full window: the same element grows (so the body is never re-mounted); Esc closes, focus comes back. It is a history entry,
 * as the app's other full-window sheets are: the system Back closes it and does not leave the record.
 */
export function useFullWindow() {
  const [full, setFull] = useState(false);
  const section = useRef<HTMLElement>(null);
  const fullButton = useRef<HTMLButtonElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  const { requestClose: closeFull } = useSheetHistory(full, () => setFull(false));
  useEscToClose(full, closeFull);
  useFullFocus(full, closeButton, fullButton);
  useTopLayer(full, section);
  // Esc inside the frame never reaches the page's keydown, so the frame says so and this closes Full window the same way.
  const onFrameEsc = useCallback(() => {
    if (modalIsOpen()) return;
    closeFull();
  }, [closeFull]);
  return { full, open: () => setFull(true), closeFull, onFrameEsc, section, fullButton, closeButton };
}
