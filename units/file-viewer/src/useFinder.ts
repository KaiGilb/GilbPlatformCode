import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from "react";
import type { FrameState, SealedFrameHandle } from "@kaigilb/gilbplatformcode-sealed-frame";
import type { TextMarks } from "@kaigilb/gilbplatformcode-text-view";
import type { ViewKind } from "./kind";
import { findInText } from "./textFind";
import { FIND_DEBOUNCE_MS, num } from "./fileViewWords";

export type { TextMarks } from "@kaigilb/gilbplatformcode-text-view";

export type Finder = {
  finding: boolean;
  query: string;
  title: string;
  inputRef: RefObject<HTMLInputElement | null>;
  /** For text: where the matches are, so the text can mark them. Null for the kinds a frame searches itself. */
  marks: TextMarks | null;
  open: () => void;
  close: () => void;
  change: (text: string) => void;
  enter: (backwards: boolean) => void;
};

type Args = { kind: ViewKind | null; frame: RefObject<SealedFrameHandle | null>; state: FrameState | null; text: string | null };

/** The match count a frame reported, as the Find box's title says it. */
function frameTitle(query: string, state: FrameState | null): string {
  const count = num(state?.matches);
  if (query === "" || count === null) return "Find in the file";
  return count === 0 ? "No matches" : `${num(state?.match) ?? 0} of ${count}`;
}

/** Find in text that is in the page: the matches of the query that was run, and the one the person is at. */
function useTextMatches(text: string | null, applied: string) {
  const starts = useMemo(() => (text === null ? [] : findInText(text, applied)), [text, applied]);
  const [at, setAt] = useState(0);
  useEffect(() => setAt(0), [starts]);
  const move = (dir: 1 | -1) => starts.length > 0 && setAt((a) => (a + dir + starts.length) % starts.length);
  return { starts, at, move };
}

/** The wait after typing before a search runs; Enter inside the wait runs it now. */
function useFindWait() {
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const stop = useCallback(() => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
  }, []);
  useEffect(() => stop, [stop]);
  const later = (fn: () => void) => {
    stop();
    timer.current = setTimeout(() => {
      timer.current = null;
      fn();
    }, FIND_DEBOUNCE_MS);
  };
  return { stop, later, waiting: () => timer.current !== null };
}

function textTitle(applied: string, count: number, at: number): string {
  if (applied === "") return "Find in the file";
  return count === 0 ? "No matches" : `${at + 1} of ${count}`;
}

type Engine = {
  local: boolean;
  frame: RefObject<SealedFrameHandle | null>;
  wait: ReturnType<typeof useFindWait>;
  found: ReturnType<typeof useTextMatches>;
  setApplied: (q: string) => void;
};

/** The search itself: in the page for text, by command for a frame. */
function runFind(e: Engine, q: string) {
  if (e.local) e.setApplied(q);
  else e.frame.current?.cmd("find", q);
}

function enterFind(e: Engine, query: string, backwards: boolean) {
  if (e.wait.waiting()) {
    // Typed and Enter before the wait is over: search now, so Enter finds the first match.
    e.wait.stop();
    runFind(e, query);
    return;
  }
  if (e.local) e.found.move(backwards ? -1 : 1);
  else e.frame.current?.cmd(backwards ? "findPrev" : "findNext");
}

/**
 * Find for every kind. A text file is searched here (it is in the page) and its matches marked; a document or a note is searched by
 * its own frame, which is told by command and answers in its state. Typing waits a moment; Enter before the wait is over runs the search now.
 */
export function useFinder({ kind, frame, state, text }: Args): Finder {
  const [finding, setFinding] = useState(false);
  const [query, setQuery] = useState("");
  const [applied, setApplied] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const wait = useFindWait();
  const local = kind === "text";
  const found = useTextMatches(local ? text : null, applied);
  const engine: Engine = { local, frame, wait, found, setApplied };
  const open = useCallback(() => {
    setFinding(true);
    requestAnimationFrame(() => {
      input.current?.focus();
      input.current?.select();
    });
  }, []);
  const close = () => {
    wait.stop();
    setFinding(false);
    setQuery("");
    setApplied("");
    if (!local) frame.current?.cmd("findClose");
  };
  const change = (value: string) => {
    setQuery(value);
    wait.later(() => runFind(engine, value));
  };
  const shownMarks = local && finding;
  const marks = useMemo<TextMarks | null>(
    () => (shownMarks && found.starts.length > 0 ? { starts: found.starts, length: applied.length, at: found.at } : null),
    [shownMarks, found.starts, found.at, applied.length],
  );
  const title = local ? textTitle(applied, found.starts.length, found.at) : frameTitle(query, state);
  return { finding, query, title, inputRef: input, marks, open, close, change, enter: (back) => enterFind(engine, query, back) };
}
