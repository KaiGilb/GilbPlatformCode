import { useEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from "react";
import type { TextMarks } from "./textMarks";

/** Above this many characters the text is drawn in pieces (of 2,000 lines or 256 K characters) so a huge log does not freeze the page. */
export const PIECED_OVER_CHARS = 2 * 1024 * 1024;
export const PIECE_LINES = 2000;
/** A piece is also never longer than this, so one huge line (a minified file, a log with no line breaks) is drawn in slices too. */
export const PIECE_CHARS = 256 * 1024;

/** Where each piece ends in the text: 2,000 lines or 256 K characters, whichever comes first (a longer line is cut). */
function pieceEnds(text: string): number[] {
  const ends: number[] = [];
  let start = 0;
  while (start < text.length) {
    let end = start;
    let lines = 0;
    while (end < text.length && lines < PIECE_LINES && end - start < PIECE_CHARS) {
      const nl = text.indexOf("\n", end);
      const lineEnd = nl < 0 ? text.length : nl + 1;
      if (lineEnd - start > PIECE_CHARS) {
        // This line would pass the limit: end the piece after the characters that still fit (a piece with nothing yet takes a slice of the line).
        end = end > start ? end : start + PIECE_CHARS;
        break;
      }
      end = lineEnd;
      lines++;
    }
    ends.push(end);
    start = end;
  }
  return ends;
}

/** The text with each match in a `<mark>` (still text content, never HTML); the one the person is at is marked as current. */
function markedText(body: string, marks: TextMarks): ReactNode[] {
  const out: ReactNode[] = [];
  let from = 0;
  marks.starts.forEach((start, i) => {
    const end = start + marks.length;
    if (start < from || end > body.length) return;
    if (start > from) out.push(body.slice(from, start));
    const current = i === marks.at;
    out.push(
      <mark
        key={start}
        data-current={current ? "true" : undefined}
        className={current ? "rounded-[2px] bg-[var(--accent)] text-[var(--accent-ink)]" : "rounded-[2px] bg-[var(--accent-soft)] text-inherit"}
      >
        {body.slice(start, end)}
      </mark>,
    );
    from = end;
  });
  out.push(body.slice(from));
  return out;
}

/** A huge text is drawn in pieces: the pieces needed to reach the match the person is at. */
function piecesFor(ends: number[] | null, marks: TextMarks | null): number {
  const start = marks?.starts[marks.at];
  if (!ends || start === undefined) return 1;
  const i = ends.findIndex((e) => e > start);
  return i < 0 ? ends.length : i + 1;
}

/**
 * The whole text as text content (never HTML) inside a `<pre>`, so the browser's own find and
 * selection work. A huge text is drawn 2,000 lines at a time as the person nears the end.
 */
/** A huge text is drawn in pieces as the person nears the end (or as Find needs a later one): how many are shown. */
function usePieces(text: string, marks: TextMarks | null) {
  const pieced = text.length > PIECED_OVER_CHARS;
  const ends = useMemo(() => (pieced ? pieceEnds(text) : null), [pieced, text]);
  const [pieces, setPieces] = useState(1);
  const [all, setAll] = useState(false);
  useEffect(() => {
    setPieces(1);
    setAll(false);
  }, [text]);
  const total = ends ? ends.length : 0;
  const shown = all ? total : Math.min(total, Math.max(pieces, piecesFor(ends, marks)));
  return { ends, total, shown, more: ends !== null && shown < total, nextPiece: () => setPieces((p) => p + 1), showAll: () => setAll(true) };
}

/** The match the person is at comes into view. */
function useScrollToMark(scroller: RefObject<HTMLDivElement | null>, marks: TextMarks | null, shown: number) {
  useEffect(() => {
    if (!marks) return;
    scroller.current?.querySelector('mark[data-current="true"]')?.scrollIntoView?.({ block: "center" });
    // `marks` itself is a new object only when the matches or the current one change.
  }, [scroller, marks, shown]);
}

export default function TextView({ text, wrap, marks = null }: { text: string; wrap: boolean; marks?: TextMarks | null }) {
  const scroller = useRef<HTMLDivElement>(null);
  const p = usePieces(text, marks);
  useScrollToMark(scroller, marks, p.shown);
  const body = p.ends ? (p.shown >= p.total ? text : text.slice(0, p.ends[p.shown - 1]).replace(/\n$/, "")) : text;
  const onScroll = () => {
    const el = scroller.current;
    if (el && p.more && el.scrollTop + el.clientHeight >= el.scrollHeight - 400) p.nextPiece();
  };
  return (
    <div ref={scroller} onScroll={onScroll} className="h-full overflow-auto p-3" data-testid="file-view-text">
      <pre
        className={
          "m-0 font-mono text-[13px] leading-[1.5] text-[var(--ink)] select-text " +
          (wrap ? "whitespace-pre-wrap break-words" : "whitespace-pre")
        }
      >
        {marks ? markedText(body, marks) : body}
      </pre>
      {p.more && (
        <div className="sticky bottom-0 flex justify-center py-2">
          <button
            type="button"
            onClick={p.showAll}
            className="min-h-[44px] px-4 rounded-[var(--r-md)] border border-[var(--line)] bg-[var(--surface)] text-[13px] text-[var(--ink)]"
          >
            Show all
          </button>
        </div>
      )}
    </div>
  );
}
