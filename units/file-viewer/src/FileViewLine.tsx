import type { ReactNode } from "react";
import { TextButton } from "./FileViewControls";

/** One quiet line of words with its buttons (an error, a limit, an empty file), right-aligned with the main act last. */
export function FileViewLine({ message, buttons, note }: { message: string; buttons: ReactNode; note?: string | null }) {
  return (
    <div className="flex flex-col gap-2" data-testid="file-view-line">
      <p className="text-[13px] text-[var(--ink-soft)]" role="status">{message}</p>
      <div className="flex flex-wrap justify-end gap-2">{buttons}</div>
      {note && <p className="text-[12.5px] text-[var(--ink-soft)]" role="status">{note}</p>}
    </div>
  );
}

export function DownloadTextButton({ onClick, disabled }: { onClick: () => void; disabled: boolean }) {
  return <TextButton onClick={onClick} disabled={disabled}>Download</TextButton>;
}

/** A line inside a section, for the cases where the file is not (or no longer) shown. */
export function LineSection({ children }: { children: ReactNode }) {
  return <section data-testid="file-view">{children}</section>;
}
