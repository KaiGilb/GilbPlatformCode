import { useState } from "react";
import type { Paging } from "./usePaging";

/**
 * The page (or slide) the person is at, as a small number field between Previous and Next: type a number and press Enter to go there.
 * It is a control, not text; its words are the hover title and the aria-label ("Page 40 of 352").
 */
export function PageBox({ paging }: { paging: Paging }) {
  const [draft, setDraft] = useState<string | null>(null);
  if (paging.at === null || paging.total === null || paging.total <= 0) return null;
  const submit = () => {
    const n = Number(draft);
    setDraft(null);
    if (draft !== null && draft.trim() !== "" && Number.isFinite(n)) paging.go(n);
  };
  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter") {
      e.preventDefault();
      submit();
    } else if (e.key === "Escape" && draft !== null) {
      // Esc takes back what was typed; with nothing typed it goes on to close Full window as everywhere.
      e.stopPropagation();
      setDraft(null);
    }
  };
  return (
    <input
      type="number"
      inputMode="numeric"
      min={1}
      max={paging.total}
      step={1}
      aria-label={paging.title}
      title={paging.title}
      value={draft ?? String(paging.at)}
      onChange={(e) => setDraft(e.target.value)}
      onFocus={(e) => e.target.select()}
      onKeyDown={onKeyDown}
      onBlur={() => setDraft(null)}
      data-testid="file-view-page-box"
      className="h-11 sm:h-9 w-[4.5rem] rounded-[var(--r-md)] border border-[var(--line)] bg-[var(--surface)] px-1 text-center text-[13px] text-[var(--ink)] [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none focus-visible:outline-2 focus-visible:outline-[var(--accent)]"
    />
  );
}
