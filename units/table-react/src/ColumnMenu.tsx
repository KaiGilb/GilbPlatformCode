import { useCallback, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import { createPortal } from "react-dom";

/** What a view column's header menu is given (`TableEditing.moveColumn`, and where the column stands among the view's columns). */
export interface ColumnMenuProps {
  columnId: string;
  label: string;
  /** False on the first view column: there is nothing to its left to swap with. */
  canMoveLeft: boolean;
  /** False on the last view column. */
  canMoveRight: boolean;
  moveColumn: (columnId: string, direction: "left" | "right") => Promise<void>;
  /** The grid's one open column menu (a column id), or null. Only one menu is open at a time. */
  openMenuColumnId: string | null;
  setOpenMenuColumnId: (id: string | null) => void;
}

const MENU_WIDTH = 150;

/**
 * A small button on a view column's header that opens a menu with "Move left" and "Move right". The menu is drawn in a portal on the
 * page's body (the header is sticky inside a scroll box that would clip it), placed from the button's box. Keys typed in it are never
 * the grid's. A move that is refused leaves the menu open with the host's message in an alert.
 */
export function ColumnMenu(props: ColumnMenuProps) {
  const { columnId, label, canMoveLeft, canMoveRight } = props;
  const { openMenuColumnId, setOpenMenuColumnId } = props;
  const open = openMenuColumnId === columnId;
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pos, setPos] = useState({ top: 0, left: 0 });
  const buttonRef = useRef<HTMLButtonElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const inFlight = useRef(false);
  const alive = useRef(true);
  const hostRef = useRef(props.moveColumn);
  hostRef.current = props.moveColumn;
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const place = useCallback(() => {
    const b = buttonRef.current;
    if (!b) return;
    const r = b.getBoundingClientRect();
    setPos({ top: r.bottom + 4, left: Math.max(8, Math.min(r.right - MENU_WIDTH, window.innerWidth - MENU_WIDTH - 8)) });
  }, []);

  const close = useCallback(() => {
    setOpenMenuColumnId(null);
    setError(null);
  }, [setOpenMenuColumnId]);

  // Another column's menu opened: this one is closed by the grid, and its error goes with it.
  useEffect(() => {
    if (!open) setError(null);
  }, [open]);

  useLayoutEffect(() => {
    if (!open) return;
    place();
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return () => {
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
    };
  }, [open, place]);

  // A click outside the menu and its button closes it without moving anything.
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node | null;
      if (t && (menuRef.current?.contains(t) || buttonRef.current?.contains(t))) return;
      close();
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [open, close]);

  const move = (direction: "left" | "right") => {
    if (inFlight.current) return;
    inFlight.current = true;
    setPending(true);
    setError(null);
    let done: Promise<void>;
    try {
      done = Promise.resolve(hostRef.current(columnId, direction));
    } catch (e) {
      done = Promise.reject(e);
    }
    done.then(
      () => {
        inFlight.current = false;
        if (!alive.current) return;
        setPending(false);
        setError(null);
        close();
      },
      (e: unknown) => {
        inFlight.current = false;
        if (!alive.current) return;
        setPending(false);
        setError(e instanceof Error && e.message ? e.message : "The column could not be moved");
      },
    );
  };

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    // Keys typed here are never the grid's (no cell selection, no row opened by Space).
    e.stopPropagation();
    if (e.key === "Escape") {
      e.preventDefault();
      close();
      buttonRef.current?.focus();
    }
  };

  const entry = "block w-full rounded-[var(--r-sm)] px-2 py-1 text-left hover:bg-[var(--paper-2)] disabled:cursor-not-allowed disabled:opacity-50";
  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        data-testid="column-menu"
        aria-label={`Column options for ${label}`}
        aria-haspopup="menu"
        aria-expanded={open}
        className="ml-1 h-[22px] min-w-[22px] shrink-0 rounded-[var(--r-sm)] px-1 text-[13px] leading-none text-[var(--ink-soft)] hover:bg-[var(--paper-3,rgba(0,0,0,0.06))]"
        onClick={() => {
          setError(null);
          if (open) close();
          else setOpenMenuColumnId(columnId);
        }}
        onKeyDown={(e) => e.stopPropagation()}
      >
        ⋯
      </button>
      {open
        ? createPortal(
            <div ref={menuRef} onKeyDown={onKeyDown} style={{ position: "fixed", top: pos.top, left: pos.left, width: MENU_WIDTH, zIndex: 60 }}>
              <div role="menu" aria-label={`Column options for ${label}`} className="rounded-[var(--r-md,6px)] border border-[var(--line)] bg-[var(--surface)] p-1 text-[13px] text-[var(--ink)] shadow-lg">
                <button type="button" role="menuitem" disabled={!canMoveLeft || pending} className={entry} onClick={() => move("left")}>
                  Move left
                </button>
                <button type="button" role="menuitem" disabled={!canMoveRight || pending} className={entry} onClick={() => move("right")}>
                  Move right
                </button>
              </div>
              {error !== null ? (
                <div role="alert" data-testid="column-move-error" className="mt-1 rounded-[var(--r-sm)] border border-[var(--line)] bg-[var(--surface)] px-2 py-1 text-[12px] text-[var(--bad,#9c4438)]">
                  {error}
                </div>
              ) : null}
            </div>,
            document.body,
          )
        : null}
    </>
  );
}
