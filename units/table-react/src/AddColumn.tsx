import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import { createPortal } from "react-dom";

/** A field the person may add as a column, as the host's search found it. */
export interface ColumnCandidate {
  term: string;
  label: string;
  status: string;
  text?: string;
}

/** What the host gives the "Add a column" button (`TableEditing.addColumn`). */
export interface AddColumnHost {
  search: (query: string) => Promise<{ candidates: ColumnCandidate[] }>;
  add: (candidate: ColumnCandidate) => Promise<void>;
  disabledReason?: string | null;
}

const DEBOUNCE_MS = 250;
const MIN_QUERY = 2;
const TEXT_LIMIT = 140;
const PANEL_WIDTH = 340;

/** The words a rejection carries, or a fallback when it carries none. */
function messageOf(e: unknown, fallback: string): string {
  return e instanceof Error && e.message ? e.message : fallback;
}

/** A candidate's text cut to its first 140 characters, with "…" when something was cut. */
function cut(text: string): string {
  return text.length > TEXT_LIMIT ? text.slice(0, TEXT_LIMIT) + "…" : text;
}

type Found = { kind: "none" } | { kind: "searching" } | { kind: "list"; query: string; candidates: ColumnCandidate[] } | { kind: "failed"; message: string };

/**
 * The header cell after the last column: a "+" button, and under it, when opened, a panel in which the person types words, sees the
 * host's matching fields and picks one. Nothing is picked for the person: no option is active after a search, Enter picks only an
 * option the arrow keys made active, and a click picks the one clicked. Every word shown is a text node, never HTML.
 *
 * The panel is drawn in a portal on the page's body, placed from the button's box: the grid's scroll box would clip a panel drawn inside
 * it, and the header is sticky inside that box.
 */
export function AddColumnHeader(props: { addColumn: AddColumnHost; colIndex: number }) {
  const { addColumn } = props;
  const disabled = typeof addColumn.disabledReason === "string";
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [found, setFound] = useState<Found>({ kind: "none" });
  const [active, setActive] = useState(-1);
  const [adding, setAdding] = useState<ColumnCandidate | null>(null);
  const [addError, setAddError] = useState<string | null>(null);
  const [pos, setPos] = useState<{ top: number; left: number }>({ top: 0, left: 0 });
  const uid = useId();
  const buttonRef = useRef<HTMLButtonElement | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const seq = useRef(0);
  const inFlight = useRef(false);
  const alive = useRef(true);
  const hostRef = useRef(addColumn);
  hostRef.current = addColumn;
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
    const left = Math.max(8, Math.min(r.right - PANEL_WIDTH, window.innerWidth - PANEL_WIDTH - 8));
    setPos({ top: r.bottom + 4, left });
  }, []);

  const close = useCallback(() => {
    seq.current++;
    setOpen(false);
    setQuery("");
    setFound({ kind: "none" });
    setActive(-1);
    setAddError(null);
  }, []);

  useLayoutEffect(() => {
    if (!open) return;
    place();
    inputRef.current?.focus();
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return () => {
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
    };
  }, [open, place]);

  // A click outside the panel and its button closes it without adding anything.
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node | null;
      if (t && (panelRef.current?.contains(t) || buttonRef.current?.contains(t))) return;
      close();
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [open, close]);

  // Escape closes the panel wherever the focus is (a click on the panel's edge can leave it on the page body), unless something
  // else already handled the key.
  useEffect(() => {
    if (!open) return;
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented || e.isComposing) return;
      close();
      buttonRef.current?.focus();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open, close]);

  // The search runs for the words typed, after a pause in typing; only the answer to the latest words is kept.
  useEffect(() => {
    if (!open) return;
    const words = query.trim();
    const mine = ++seq.current;
    setActive(-1);
    if (words.length < MIN_QUERY) {
      setFound({ kind: "none" });
      return;
    }
    setFound({ kind: "searching" });
    const timer = setTimeout(() => {
      let asked: Promise<{ candidates: ColumnCandidate[] }>;
      try {
        asked = Promise.resolve(hostRef.current.search(words));
      } catch (e) {
        asked = Promise.reject(e);
      }
      asked.then(
        (answer) => {
          if (!alive.current || seq.current !== mine) return;
          setFound({ kind: "list", query: words, candidates: answer.candidates });
        },
        (e: unknown) => {
          if (!alive.current || seq.current !== mine) return;
          setFound({ kind: "failed", message: messageOf(e, "") });
        },
      );
    }, DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [query, open]);

  const candidates = found.kind === "list" ? found.candidates : [];

  const pick = (candidate: ColumnCandidate) => {
    if (inFlight.current) return;
    inFlight.current = true;
    setAdding(candidate);
    setAddError(null);
    let done: Promise<void>;
    try {
      done = Promise.resolve(hostRef.current.add(candidate));
    } catch (e) {
      done = Promise.reject(e);
    }
    done.then(
      () => {
        inFlight.current = false;
        if (!alive.current) return;
        setAdding(null);
        close();
        buttonRef.current?.focus();
      },
      (e: unknown) => {
        inFlight.current = false;
        if (!alive.current) return;
        setAdding(null);
        setAddError(messageOf(e, "The column could not be added"));
        // A mouse pick took the focus off the search box; it goes back there, its text and results kept, so typing and Escape work.
        inputRef.current?.focus();
      },
    );
  };

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    // Keys typed here are never the grid's (no cell selection, no row opened by Space).
    e.stopPropagation();
    if (e.nativeEvent.isComposing) return;
    if (e.key === "Escape") {
      e.preventDefault();
      close();
      buttonRef.current?.focus();
    } else if (e.key === "ArrowDown") {
      e.preventDefault();
      if (candidates.length > 0) setActive((a) => Math.min(candidates.length - 1, a + 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      if (candidates.length > 0) setActive((a) => Math.max(0, a - 1));
    } else if (e.key === "Enter") {
      e.preventDefault();
      const chosen = active >= 0 ? candidates[active] : undefined;
      if (chosen) pick(chosen);
    }
  };

  const optionId = (i: number) => `${uid}-opt-${i}`;
  return (
    <div role="columnheader" aria-colindex={props.colIndex} data-testid="table-add-column-cell" className="flex min-w-0 items-center justify-center border-r border-[var(--line-2)]">
      <button
        ref={buttonRef}
        type="button"
        data-testid="table-add-column"
        aria-label="Add a column"
        aria-haspopup="dialog"
        aria-expanded={open}
        disabled={disabled}
        title={disabled ? (addColumn.disabledReason as string) : undefined}
        className="h-[26px] min-w-[26px] rounded-[var(--r-sm)] px-1.5 text-[15px] leading-none text-[var(--ink-soft)] hover:bg-[var(--paper-3,rgba(0,0,0,0.06))] disabled:cursor-not-allowed disabled:opacity-50"
        onClick={() => (open ? close() : setOpen(true))}
      >
        +
      </button>
      {open
        ? createPortal(
            <div
              ref={panelRef}
              data-testid="add-column-panel"
              role="dialog"
              aria-label="Add a column"
              onKeyDown={onKeyDown}
              onMouseDown={(e) => {
                // A click on the panel's padding or edge must not take the focus out of the panel.
                const t = e.target as HTMLElement;
                if (t.closest("input, button, [role='option']")) return;
                e.preventDefault();
                inputRef.current?.focus();
              }}
              className="rounded-[var(--r-md,6px)] border border-[var(--line)] bg-[var(--surface)] p-2 text-[13px] text-[var(--ink)] shadow-lg"
              style={{ position: "fixed", top: pos.top, left: pos.left, width: PANEL_WIDTH, maxWidth: "calc(100vw - 16px)", zIndex: 60 }}
            >
              <input
                ref={inputRef}
                type="text"
                aria-label="Find a field"
                role="combobox"
                aria-expanded={candidates.length > 0}
                aria-controls={`${uid}-list`}
                aria-activedescendant={active >= 0 && candidates[active] ? optionId(active) : undefined}
                placeholder="Find a field"
                value={query}
                onChange={(e) => {
                  setQuery(e.target.value);
                  setAddError(null);
                }}
                className="h-[30px] w-full min-w-0 rounded-[var(--r-sm)] border border-[var(--line)] bg-transparent px-2 text-[13px] outline-none"
              />
              <div id={`${uid}-list`} role="listbox" aria-label="Fields found" data-testid="add-column-results" className="mt-1 max-h-[280px] overflow-auto">
                {found.kind === "searching" ? <div className="px-1 py-1 text-[12px] text-[var(--ink-faint)]">Searching…</div> : null}
                {found.kind === "failed" ? (
                  <div role="alert" className="px-1 py-1 text-[12px] text-[var(--bad,#9c4438)]">
                    {"The fields could not be searched. " + found.message}
                  </div>
                ) : null}
                {found.kind === "list" && found.candidates.length === 0 ? (
                  <div data-testid="add-column-none" className="px-1 py-1 text-[12px] text-[var(--ink-soft)]">
                    {`No live field is named “${found.query}”. New names come with a later step.`}
                  </div>
                ) : null}
                {candidates.map((c, i) => (
                  <div
                    key={c.term}
                    id={optionId(i)}
                    role="option"
                    aria-selected={i === active}
                    data-testid="add-column-option"
                    onClick={() => pick(c)}
                    onMouseMove={() => (active === i ? undefined : setActive(i))}
                    className={"cursor-pointer rounded-[var(--r-sm)] px-1.5 py-1 " + (i === active ? "bg-[var(--paper-2)]" : "")}
                  >
                    <div className="flex items-center gap-1.5">
                      <span className="min-w-0 truncate font-semibold">{c.label}</span>
                      <span className="shrink-0 rounded-[var(--r-sm)] border border-[var(--line)] px-1 text-[10.5px] text-[var(--ink-soft)]">{c.status}</span>
                    </div>
                    <div className="truncate text-[11px] text-[var(--ink-faint)]">{c.term}</div>
                    {c.text ? <div className="text-[12px] text-[var(--ink-soft)]">{cut(c.text)}</div> : null}
                  </div>
                ))}
              </div>
              {adding ? <div className="px-1 pt-1 text-[12px] text-[var(--ink-soft)]">{`Adding ${adding.label}…`}</div> : null}
              {addError !== null ? (
                <div role="alert" data-testid="add-column-error" className="px-1 pt-1 text-[12px] text-[var(--bad,#9c4438)]">
                  {addError}
                </div>
              ) : null}
            </div>,
            document.body,
          )
        : null}
    </div>
  );
}
