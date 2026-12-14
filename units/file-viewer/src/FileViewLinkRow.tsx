import { middleTruncate } from "./fileViewWords";

/** One link the frame asked to open, with a way to close the row and to open it. */
export function FileViewLinkRow({ link, onClose }: { link: string; onClose: () => void }) {
  return (
    <div
      className="flex items-center gap-2 rounded-[var(--r-md)] border border-[var(--line-2)] bg-[var(--surface-sunken)] px-3 py-1 text-[12.5px] text-[var(--ink-soft)]"
      data-testid="file-view-link"
    >
      <span className="min-w-0 flex-1 truncate" title={link}>{middleTruncate(link)}</span>
      {/* Close first and the main act last, as the app's button rows do. */}
      <div className="flex flex-1 justify-end gap-2" data-plan-button-row>
        <button type="button" onClick={onClose} className="min-h-[44px] sm:min-h-[32px] px-3 rounded-[var(--r-md)] text-[13px] text-[var(--ink-soft)] hover:bg-[var(--sel)]">
          Close
        </button>
        <button
          type="button"
          onClick={() => window.open(link, "_blank", "noopener,noreferrer")}
          className="min-h-[44px] sm:min-h-[32px] px-3 rounded-[var(--r-md)] border border-[var(--line)] bg-[var(--surface)] text-[13px] text-[var(--ink)] hover:border-[var(--focus)]"
        >
          Open
        </button>
      </div>
    </div>
  );
}
