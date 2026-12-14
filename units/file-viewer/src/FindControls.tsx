import { Icon, ToolButton } from "./FileViewControls";
import type { Finder } from "./useFinder";

/** The Find button and, while Find is open, its one small box in the same row. Enter is next, Shift+Enter previous, Esc closes. */
export function FindControls({ finder }: { finder: Finder }) {
  const { finding } = finder;
  return (
    <>
      <ToolButton label="Find" onClick={() => (finding ? finder.close() : finder.open())} pressed={finding}>
        <Icon><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></Icon>
      </ToolButton>
      {finding && (
        <input
          ref={finder.inputRef}
          type="search"
          aria-label="Find in the file"
          title={finder.title}
          value={finder.query}
          onChange={(e) => finder.change(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              finder.enter(e.shiftKey);
            } else if (e.key === "Escape") {
              e.preventDefault();
              e.stopPropagation();
              finder.close();
            }
          }}
          className="h-11 sm:h-9 min-w-0 w-40 rounded-[var(--r-md)] border border-[var(--line)] bg-[var(--surface)] px-2 text-[13px] text-[var(--ink)] focus-visible:outline-2 focus-visible:outline-[var(--accent)]"
        />
      )}
    </>
  );
}
