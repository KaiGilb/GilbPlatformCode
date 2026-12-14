import type { ReactNode, Ref } from "react";

export function Icon({ children }: { children: ReactNode }) {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {children}
    </svg>
  );
}

type ToolButtonProps = {
  label: string;
  /** The hover hint when it should say more than the label. */
  title?: string;
  onClick: () => void;
  children: ReactNode;
  buttonRef?: Ref<HTMLButtonElement>;
  disabled?: boolean;
  pressed?: boolean;
};

export function ToolButton({ label, title, onClick, children, buttonRef, disabled, pressed }: ToolButtonProps) {
  return (
    <button
      ref={buttonRef}
      type="button"
      aria-label={label}
      title={title ?? label}
      aria-pressed={pressed}
      disabled={disabled}
      onClick={onClick}
      className="inline-flex items-center justify-center h-11 w-11 min-h-[44px] min-w-[44px] sm:h-9 sm:w-9 sm:min-h-0 sm:min-w-0 rounded-[var(--r-md)] text-[var(--ink-soft)] hover:bg-[var(--sel)] hover:text-[var(--ink)] disabled:opacity-50 disabled:pointer-events-none focus-visible:outline-2 focus-visible:outline-[var(--accent)]"
    >
      {children}
    </button>
  );
}

export function TextButton({ onClick, children, title, disabled }: { onClick: () => void; children: ReactNode; title?: string; disabled?: boolean }) {
  return (
    <button
      type="button"
      title={title}
      disabled={disabled}
      onClick={onClick}
      className="min-h-[44px] px-4 rounded-[var(--r-md)] border border-[var(--line)] bg-[var(--surface)] text-[13px] text-[var(--ink)] hover:border-[var(--focus)] disabled:opacity-50"
    >
      {children}
    </button>
  );
}
