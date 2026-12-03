import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import { createPortal } from "react-dom";
import { withoutInvisible } from "./blankName";
import { placePanel } from "./placePanel";

/** A field the person may add as a column, as the host's search found it. */
export interface ColumnCandidate {
  term: string;
  label: string;
  status: string;
  text?: string;
}

/** What the host gives to make a NEW field when none found fits. Absent: the panel offers nothing new (as in 0.8.x). */
export interface AddColumnCreate {
  /** A sentence: why a new field cannot be made now. A string turns the action off and is shown. */
  disabledReason?: string | null;
  /** Make the field and add it as a column. Resolves when the column is added; rejects with an Error whose message is shown. */
  run: (input: { label: string; meaning: string }) => Promise<void>;
  /**
   * Called once, with the words of the rejection, when a make FAILS after its panel was closed (Escape, the "+" button, a pick elsewhere) or
   * after the component was unmounted: nobody is left to read the panel's own error line, so the host tells it. Not called for a failure
   * the panel shows, nor for a success. Absent: such a failure is dropped, as in 0.9.1.
   */
  onUntold?: (message: string) => void;
}

/** What the host gives the "Add a column" button (`TableEditing.addColumn`). */
export interface AddColumnHost {
  search: (query: string) => Promise<{ candidates: ColumnCandidate[] }>;
  add: (candidate: ColumnCandidate) => Promise<void>;
  disabledReason?: string | null;
  create?: AddColumnCreate;
}

const DEBOUNCE_MS = 250;
const MIN_QUERY = 2;
const TEXT_LIMIT = 140;
const PANEL_WIDTH = 340;
/** The panel's height before it is measured (a search box and a few lines). */
const PANEL_HEIGHT_GUESS = 200;
const NAME_MAX = 80;
const MEANING_MAX = 200;
const SHARED_LINE = "A new field's name and meaning are shared: everyone on GilbPlatform can see and use them. Do not put private words in them.";

/** The first reason a new field's name or meaning cannot be sent, or null when both can. */
function whyNot(name: string, meaning: string): string | null {
  if (name.length < 1) return "Give the field a name.";
  if (name.length > NAME_MAX) return "The name can be at most 80 characters.";
  if (meaning.length < 1) return "Say in one line what it means.";
  if (meaning.length > MEANING_MAX) return "The meaning can be at most 200 characters.";
  return null;
}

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
  const [mode, setMode] = useState<"find" | "new">("find");
  const [newName, setNewName] = useState("");
  const [newMeaning, setNewMeaning] = useState("");
  const [making, setMaking] = useState<string | null>(null);
  const [makeError, setMakeError] = useState<string | null>(null);
  const [pos, setPos] = useState<{ top: number; left: number }>({ top: 0, left: 0 });
  const uid = useId();
  const buttonRef = useRef<HTMLButtonElement | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const nameRef = useRef<HTMLInputElement | null>(null);
  const meaningRef = useRef<HTMLInputElement | null>(null);
  const runSeq = useRef(0);
  const making_ = useRef(false);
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
    // The blank row of a short table must stay reachable while the panel is open: the panel goes above or beside it when there is room.
    const blank = b.closest('[role="grid"]')?.querySelector('[data-testid="table-new-row"]');
    const a = blank ? blank.getBoundingClientRect() : null;
    const measured = panelRef.current?.getBoundingClientRect().height ?? 0;
    const p = placePanel({
      button: r,
      panel: { width: Math.min(PANEL_WIDTH, window.innerWidth - 16), height: measured > 0 ? measured : PANEL_HEIGHT_GUESS },
      viewport: { width: window.innerWidth, height: window.innerHeight },
      avoid: a,
    });
    setPos({ top: p.top, left: p.left });
  }, []);

  const close = useCallback(() => {
    seq.current++;
    setOpen(false);
    setQuery("");
    setFound({ kind: "none" });
    setActive(-1);
    setAddError(null);
    // A run that is still going is not cancelled, but its settle is never heard again.
    runSeq.current++;
    making_.current = false;
    setMode("find");
    setNewName("");
    setNewMeaning("");
    setMaking(null);
    setMakeError(null);
  }, []);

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
  // The panel's height changes with its content (results, the form, a line of error): its place is worked out again.
  useLayoutEffect(() => {
    if (open) place();
  }, [open, place, mode, found, makeError, addError, making, adding]);

  // The focus follows the mode: the search box in find mode, the meaning in the form.
  useLayoutEffect(() => {
    if (!open) return;
    (mode === "new" ? meaningRef.current : inputRef.current)?.focus();
  }, [open, mode]);

  // The focus is the person's: a move after a make or a pick ends is made only when the focus is on the page body, in the panel or on the
  // "+" button. Never out of another focused element (a dialog, the chat, a cell).
  const mayMoveFocus = (): boolean => {
    const a = document.activeElement;
    if (!a || a === document.body || a === document.documentElement) return true;
    return !!panelRef.current?.contains(a) || !!buttonRef.current?.contains(a);
  };

  // A refused make puts the focus back on the name, once its box is enabled again (only where the focus may be moved).
  useLayoutEffect(() => {
    if (makeError !== null && mayMoveFocus()) nameRef.current?.focus();
  }, [makeError]);

  // A click outside the panel and its button closes it without adding anything, except while a make runs: the person must be free to use
  // the rest of the page (the chat, an approval card, Stop), and the outcome is shown here when the run ends.
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node | null;
      if (t && (panelRef.current?.contains(t) || buttonRef.current?.contains(t))) return;
      if (making_.current) return;
      close();
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [open, close]);

  // Escape closes the panel wherever the focus is (a click on the panel's edge can leave it on the page body), unless something
  // else already handled the key. While a make runs, only an Escape that belongs to the panel, its button or the page itself counts: one
  // pressed in another focused element (the chat's message box, a dialog) is that element's.
  useEffect(() => {
    if (!open) return;
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented || e.isComposing) return;
      if (making_.current) {
        const t = e.target as Node | null;
        const ours = !t || t === document.body || t === document.documentElement || t === document || !!panelRef.current?.contains(t) || !!buttonRef.current?.contains(t);
        if (!ours) return;
      }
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
        const mayMove = mayMoveFocus();
        close();
        if (mayMove) buttonRef.current?.focus();
      },
      (e: unknown) => {
        inFlight.current = false;
        if (!alive.current) return;
        setAdding(null);
        setAddError(messageOf(e, "The column could not be added"));
        // A mouse pick took the focus off the search box; it goes back there, its text and results kept, so typing and Escape work
        // (unless the focus is in another focused element by now).
        if (mayMoveFocus()) inputRef.current?.focus();
      },
    );
  };

  const cleanName = withoutInvisible(newName).trim();
  const cleanMeaning = newMeaning.trim();
  const invalidWhy = whyNot(cleanName, cleanMeaning);

  const make = () => {
    if (making_.current || whyNot(cleanName, cleanMeaning) !== null) return;
    const run = hostRef.current.create?.run;
    if (!run) return;
    making_.current = true;
    const mine = ++runSeq.current;
    setMaking(cleanName);
    setMakeError(null);
    let done: Promise<void>;
    try {
      done = Promise.resolve(run({ label: cleanName, meaning: cleanMeaning }));
    } catch (e) {
      done = Promise.reject(e);
    }
    done.then(
      () => {
        if (!alive.current || runSeq.current !== mine) return;
        making_.current = false;
        const mayMove = mayMoveFocus();
        close();
        if (mayMove) buttonRef.current?.focus();
      },
      (e: unknown) => {
        // Its panel is gone (closed, or unmounted): the host is told, once, since nobody is left to read the panel's error line.
        if (!alive.current || runSeq.current !== mine) {
          const untold = hostRef.current.create?.onUntold;
          if (untold) {
            try {
              untold(messageOf(e, "The field could not be made."));
            } catch {
              /* the host's own callback failing is not the panel's */
            }
          }
          return;
        }
        making_.current = false;
        setMaking(null);
        setMakeError(messageOf(e, "The field could not be made."));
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
    } else if (mode === "new") {
      // Enter in either text box sends the form when it is valid; on a button it keeps its own meaning.
      if (e.key === "Enter" && (e.target as HTMLElement).tagName === "INPUT") {
        e.preventDefault();
        make();
      }
    } else if (e.key === "ArrowDown") {
      e.preventDefault();
      if (candidates.length > 0) setActive((a) => Math.min(candidates.length - 1, a + 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      if (candidates.length > 0) setActive((a) => Math.max(0, a - 1));
    } else if (e.key === "Enter") {
      // A button keeps its own Enter (the click that follows): the "Make a new field" button opens its form. Enter picks only in the search box.
      if ((e.target as HTMLElement).tagName === "BUTTON") return;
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
                (mode === "new" ? meaningRef : inputRef).current?.focus();
              }}
              className="rounded-[var(--r-md,6px)] border border-[var(--line)] bg-[var(--surface)] p-2 text-[13px] text-[var(--ink)] shadow-lg"
              style={{ position: "fixed", top: pos.top, left: pos.left, width: PANEL_WIDTH, maxWidth: "calc(100vw - 16px)", zIndex: 60 }}
            >
              {mode === "find" ? (
                <>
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
                    {`No live field is named “${found.query}”.` + (addColumn.create ? "" : " New names come with a later step.")}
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
                  {found.kind === "list" && addColumn.create ? (
                    <div className="px-1 pt-1">
                      <button
                        type="button"
                        data-testid="add-column-new"
                        disabled={typeof addColumn.create.disabledReason === "string"}
                        onClick={() => {
                          setNewName(found.query);
                          setNewMeaning("");
                          setMakeError(null);
                          setMode("new");
                        }}
                        className="w-full rounded-[var(--r-sm)] border border-[var(--line)] px-2 py-1 text-left text-[12px] disabled:cursor-not-allowed disabled:opacity-50"
                      >
                        {(found.candidates.length === 0 ? "" : "None of these? ") + `Make “${found.query}” a new field…`}
                      </button>
                      {typeof addColumn.create.disabledReason === "string" ? (
                        <div data-testid="add-column-new-off" className="pt-1 text-[12px] text-[var(--ink-soft)]">
                          {addColumn.create.disabledReason}
                        </div>
                      ) : null}
                    </div>
                  ) : null}
                </>
              ) : (
                <div data-testid="add-column-new-form">
                  <div data-testid="add-column-new-shared" className="px-1 pb-1 text-[12px] text-[var(--ink-soft)]">
                    {SHARED_LINE}
                  </div>
                  <label htmlFor={`${uid}-new-name`} data-testid="add-column-new-name-label" className="px-1 pb-[2px] block text-[12px] text-[var(--ink-soft)]">
                    Field name
                  </label>
                  <input
                    id={`${uid}-new-name`}
                    ref={nameRef}
                    type="text"
                    aria-label="New field name"
                    data-testid="add-column-new-name"
                    value={newName}
                    disabled={making !== null}
                    onChange={(e) => setNewName(e.target.value)}
                    className="mb-1 h-[30px] w-full min-w-0 rounded-[var(--r-sm)] border border-[var(--line)] bg-transparent px-2 text-[13px] outline-none"
                  />
                  <label htmlFor={`${uid}-new-meaning`} data-testid="add-column-new-meaning-label" className="px-1 pb-[2px] block text-[12px] text-[var(--ink-soft)]">
                    What the field means (one line — not a value)
                  </label>
                  <input
                    id={`${uid}-new-meaning`}
                    ref={meaningRef}
                    type="text"
                    aria-label="What it means"
                    data-testid="add-column-new-meaning"
                    placeholder="e.g. Whether a person is single, married, divorced or widowed"
                    value={newMeaning}
                    disabled={making !== null}
                    onChange={(e) => setNewMeaning(e.target.value)}
                    className="h-[30px] w-full min-w-0 rounded-[var(--r-sm)] border border-[var(--line)] bg-transparent px-2 text-[13px] outline-none"
                  />
                  {invalidWhy !== null && making === null ? (
                    <div data-testid="add-column-new-why" className="px-1 pt-1 text-[12px] text-[var(--ink-soft)]">
                      {invalidWhy}
                    </div>
                  ) : null}
                  {making !== null ? (
                    <div role="status" data-testid="add-column-new-working" className="px-1 pt-1 text-[12px] text-[var(--ink-soft)]">
                      {`Making “${making}”… This can take a minute.`}
                    </div>
                  ) : null}
                  {makeError !== null ? (
                    <div role="alert" data-testid="add-column-new-error" className="px-1 pt-1 text-[12px] text-[var(--bad,#9c4438)]">
                      {makeError}
                    </div>
                  ) : null}
                  <div className="flex justify-end gap-1 pt-2">
                    <button
                      type="button"
                      data-testid="add-column-new-back"
                      disabled={making !== null}
                      onClick={() => {
                        setMakeError(null);
                        setMode("find");
                      }}
                      className="rounded-[var(--r-sm)] border border-[var(--line)] px-2 py-1 text-[12px] disabled:opacity-50"
                    >
                      Back
                    </button>
                    <button
                      type="button"
                      data-testid="add-column-new-submit"
                      disabled={invalidWhy !== null || making !== null}
                      onClick={make}
                      className="rounded-[var(--r-sm)] border border-[var(--line)] px-2 py-1 text-[12px] font-semibold disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      Make field
                    </button>
                  </div>
                </div>
              )}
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
