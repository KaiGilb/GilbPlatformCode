/**
 * A full-width top sheet of grouped links (default 80dvh) with a band below it that closes it. It is a native
 * popover: every link is in the built HTML, and the host's `<button popovertarget={panelId}>` opens it with no
 * script. The plain script in `./enhance` adds the focus, Tab, link and scroll behaviour, and this component
 * calls it in one effect. No React state: the browser holds whether it is open.
 */
import { useEffect, useId, useRef, type CSSProperties, type ElementType, type ReactNode } from "react";
import { enhanceMegaMenu, type CloseReason } from "./enhance";
import type { MenuGroup, MenuStack } from "./types";
import "./mega-menu.css";

export interface MegaMenuProps {
  /** The regions of the sheet. A `MenuStack` is one cell holding several groups. */
  groups: (MenuGroup | MenuStack)[];
  /** Id of the menu: the host's `<button popovertarget>` names it. Default a generated one. */
  panelId?: string;
  /** For a web app that holds the open state itself. Leave it out and the browser holds it. */
  open?: boolean;
  /** Accessible name of the dialog. */
  label?: string;
  /** Accessible name of the nav inside it. */
  navLabel?: string;
  closeLabel?: string;
  /** The host's route link, given `to`. An `external` item is always a plain `<a href>`. */
  linkComponent?: ElementType;
  /** Height of the sheet. The band below covers the rest. */
  sheetHeight?: string;
  /** Max width of the group grid. */
  maxWidth?: string;
  /** Drawn above the Close button. */
  footer?: ReactNode;
  /** The visitor closed it. Only where React runs. */
  onClose?: (reason: CloseReason) => void;
  onPointerEnter?: () => void;
  onPointerLeave?: () => void;
}

/** A stack holds an array of groups. A group that only carries a non-array `stack` key stays a group. */
const isStack = (entry: MenuGroup | MenuStack): entry is MenuStack => Array.isArray((entry as MenuStack).stack);

export function MegaMenu({
  groups,
  panelId,
  open,
  label = "Site menu",
  navLabel = "Main",
  closeLabel = "Close",
  linkComponent = "a",
  sheetHeight = "80dvh",
  maxWidth = "80rem",
  footer,
  onClose,
  onPointerEnter,
  onPointerLeave,
}: MegaMenuProps) {
  const uid = useId().replace(/[^A-Za-z0-9_-]/g, "") || "mm";
  const id = panelId || uid;
  const root = useRef<HTMLDivElement>(null);
  const latest = useRef({ open, onClose });
  latest.current = { open, onClose };

  useEffect(() => {
    const el = root.current!;
    // A close the host asked for itself is not reported back to it.
    const closed = (e: Event) => {
      if (latest.current.open !== false) latest.current.onClose?.((e as CustomEvent<{ reason: CloseReason }>).detail.reason);
    };
    el.addEventListener("gw-mega-close", closed);
    const off = enhanceMegaMenu(el);
    return () => {
      off();
      el.removeEventListener("gw-mega-close", closed);
    };
  }, []);
  useEffect(() => {
    const el = root.current!;
    if (open !== undefined && typeof el.showPopover === "function" && el.matches(":popover-open") !== open) el.togglePopover(open);
  }, [open]);

  const Route = linkComponent;
  const link = (href: string, external: boolean | undefined, className: string, children: ReactNode) =>
    external ? (
      <a className={className} href={href}>{children}</a>
    ) : (
      <Route className={className} {...(linkComponent === "a" ? { href } : { to: href })}>{children}</Route>
    );

  // One stagger index runs across every row, including rows inside a stack; the call to action takes the next.
  let n = 0;
  const row = (key: string | number, children: ReactNode) => (
    <li key={key} className="gw-mega-item" style={{ "--i": n++ } as CSSProperties}>{children}</li>
  );
  const drawGroup = (group: MenuGroup, key: string) => {
    // Static-only groups are audience cards unless the host asked for "link" or "quiet".
    const card =
      group.tone === "card" ||
      (group.tone !== "link" && group.tone !== "quiet" && group.items.length > 0 && group.items.every((i) => !i.href));
    const quiet = group.tone === "quiet";
    const text = quiet ? "gw-mega-quiet" : card ? "gw-mega-item-label" : "gw-mega-item-label gw-mega-display";
    const list = [
      "gw-mega-list",
      group.columns === 2 && "gw-mega-cols-2",
      card && !quiet && "gw-mega-list-card",
      quiet && "gw-mega-list-quiet",
      quiet && group.items.every((i) => !i.sub) && "gw-mega-list-plain",
    ].filter(Boolean).join(" ");
    const headingId = `${uid}-g${key}`;
    return (
      <div key={key}>
        <p id={headingId} className="gw-mega-label">{group.heading}</p>
        <ul className={list} aria-labelledby={headingId}>
          {group.items.map((item, i) => {
            const inside = (
              <>
                <span className={text}>{item.label}</span>
                {item.sub ? <span className="gw-mega-sub">{item.sub}</span> : null}
              </>
            );
            return row(i, item.href ? link(item.href, item.external, "gw-mega-link", inside) : <div className="gw-mega-static">{inside}</div>);
          })}
          {group.cta ? row("cta", link(group.cta.href, group.cta.external, "gw-mega-link gw-mega-cta", group.cta.label)) : null}
        </ul>
      </div>
    );
  };

  const span = groups.length ? Math.floor(12 / groups.length) : 12;
  return (
    <div
      ref={root}
      id={id}
      popover="auto"
      className="gw-mega"
      data-enhance="mega-menu"
      style={{ "--gw-mega-sheet": sheetHeight, "--gw-mega-max": maxWidth } as CSSProperties}
    >
      <div className="gw-mega-sheet" role="dialog" aria-label={label} onMouseEnter={onPointerEnter} onMouseLeave={onPointerLeave}>
        <div className="gw-mega-ground" aria-hidden="true" />
        <nav className="gw-mega-nav" aria-label={navLabel}>
          <div className="gw-mega-body">
            <div className="gw-mega-grid">
              {groups.map((entry, c) => (
                <div key={c} className={isStack(entry) ? "gw-mega-group gw-mega-stack" : "gw-mega-group"} style={{ "--gw-mega-span": entry.span ?? span } as CSSProperties}>
                  <div className={isStack(entry) ? "gw-mega-stack-inner" : undefined}>
                    {(isStack(entry) ? entry.stack : [entry]).map((g, i) => drawGroup(g, `${c}-${i}`))}
                  </div>
                </div>
              ))}
            </div>
          </div>
          {footer ? <div className="gw-mega-footer">{footer}</div> : null}
          <button type="button" className="gw-mega-close" popoverTarget={id} popoverTargetAction="hide">
            <span>{closeLabel}</span>
            <svg className="gw-mega-close-icon" viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" focusable="false">
              <path d="M6 9l6 6 6-6" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </button>
        </nav>
      </div>
      {/* Not a Tab stop: Close and Escape are the keyboard's ways. */}
      <button type="button" className="gw-mega-catcher" aria-hidden="true" tabIndex={-1} popoverTarget={id} popoverTargetAction="hide" />
    </div>
  );
}
