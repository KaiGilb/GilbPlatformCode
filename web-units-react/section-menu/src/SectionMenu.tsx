/**
 * A website's section menu: a header button that says where you are, and a large panel that takes the visitor
 * anywhere on the site. It draws plain HTML that works with no script (a <nav> holding a native <details>, with
 * every section and every page as links); the behaviour is the plain script in `./enhance`, which this
 * component calls in one effect so it also works inside a React web app. No React state.
 */
import { Fragment, useEffect, useId, useImperativeHandle, useRef, type ElementType, type ReactNode, type Ref } from "react";
import { enhanceSectionMenu, type SectionMenuHandle as Script } from "./enhance";
import { DEFAULT_WEB_LABELS, type WebMenuLabels } from "./labels";
import { currentSectionId, normalisePath, placesFor, type WebMenu, type WebMenuLink, type WebMenuSection } from "./menu";
import "./section-menu.css";

export interface SectionMenuHandle {
  show: () => void;
  close: () => void;
}

export interface SectionMenuProps {
  /** The site's menu. */
  menu: WebMenu;
  /** The current page's path; it decides "You are here", and a change closes the menu. */
  currentPath: string;
  /** The host's route link, given `to`. Default a plain `<a>`, given `href`. */
  linkComponent?: ElementType;
  /** Every word the menu draws. English by default. */
  labels?: Partial<WebMenuLabels>;
  /** What the button shows: the section you are in (default), or the word `menu` of `labels`. */
  triggerText?: "section" | "menu";
  /** The level of the panel's headings. Default 2. */
  headingLevel?: 2 | 3 | 4 | 5;
  /** The visitor chose a link (the menu has closed). Only where React runs. */
  onNavigate?: (link: WebMenuLink) => void;
  /** The menu opened or closed. Only where React runs. */
  onOpenChange?: (open: boolean) => void;
  ref?: Ref<SectionMenuHandle>;
}

/** A section with pages but no page of its own: tapping it shows its pages (it has nowhere to go). */
const hasNoPage = (s: WebMenuSection) => !s.to && !s.href;

export function SectionMenu({
  menu,
  currentPath,
  linkComponent = "a",
  labels,
  triggerText = "section",
  headingLevel = 2,
  onNavigate,
  onOpenChange,
  ref,
}: SectionMenuProps) {
  const L: WebMenuLabels = { ...DEFAULT_WEB_LABELS, ...labels };
  // A section is never "coming". Untyped data that says so anyway is left out, pages and all, so the menu never
  // links an unbuilt page.
  const sections = menu.sections.filter((s) => {
    if (!(s as { coming?: unknown }).coming) return true;
    if ((import.meta as { env?: { DEV?: boolean } }).env?.DEV) {
      console.warn(`[section-menu] section "${s.id}" is marked coming and is left out: a section is never coming; mark its pages instead.`);
    }
    return false;
  });
  const currentId = currentSectionId({ ...menu, sections }, currentPath);
  const current = sections.find((s) => s.id === currentId);
  const hasSubPages = sections.some((s) => s.links?.length);
  const placed = sections.map((s) => [s, placesFor(s, menu.places)] as const).filter(([, p]) => p.length);
  const panelId = `section-menu-${useId()}`;
  // With the word "Menu" on the button, its accessible name begins with that word.
  const worded = triggerText === "menu";
  const shownText = worded ? L.menu : (current?.label ?? L.menu);
  const name = !worded ? L.trigger(shownText) : current ? `${L.menu}: ${L.trigger(current.label)}` : L.menu;
  const H = `h${headingLevel}` as "h2";
  const H2 = `h${headingLevel + 1}` as "h3";

  const root = useRef<HTMLElement>(null);
  const script = useRef<Script | null>(null);
  const latest = useRef({ menu, onNavigate, onOpenChange });
  latest.current = { menu, onNavigate, onOpenChange };

  useEffect(() => {
    const el = root.current!;
    const navigate = (e: Event) => {
      const { menu, onNavigate } = latest.current;
      const id = (e as CustomEvent<{ id: string }>).detail.id;
      const links = menu.sections.flatMap((s): WebMenuLink[] => [s, ...(s.links ?? [])]);
      const link = id === "cta" && menu.cta ? { id, ...menu.cta } : [...links, ...(menu.places ?? [])].find((l) => l.id === id);
      if (link) onNavigate?.(link);
    };
    const openChange = (e: Event) => latest.current.onOpenChange?.((e as CustomEvent<{ open: boolean }>).detail.open);
    el.addEventListener("gw-menu-navigate", navigate);
    el.addEventListener("gw-menu-open", openChange);
    script.current = enhanceSectionMenu(el);
    return () => {
      script.current?.();
      script.current = null;
      el.removeEventListener("gw-menu-navigate", navigate);
      el.removeEventListener("gw-menu-open", openChange);
    };
  }, []);

  // A change of page closes the menu (a link in the page, the back button).
  const path = normalisePath(currentPath);
  const lastPath = useRef(path);
  useEffect(() => {
    if (lastPath.current === path) return;
    lastPath.current = path;
    script.current?.close(false);
  }, [path]);

  useImperativeHandle(ref, () => ({ show: () => script.current?.show(), close: () => script.current?.close() }), []);

  const Route = linkComponent;
  /** A route goes through the host's link component; an address is a plain link. */
  const link = (to: { to?: string; href?: string; newTab?: boolean }, props: object, children: ReactNode) =>
    to.href ? (
      <a {...props} href={to.href} {...(to.newTab ? { target: "_blank", rel: "noopener noreferrer" } : {})}>{children}</a>
    ) : (
      <Route {...props} {...(linkComponent === "a" ? { href: to.to } : { to: to.to })}>{children}</Route>
    );

  const option = (o: WebMenuLink) => (
    <li key={o.id}>
      {o.coming ? (
        // tabIndex -1: Tab skips it with scripts off too; the arrows still land on it.
        <button type="button" tabIndex={-1} className="gw-menu-item gw-menu-option gw-menu-coming-item" data-option={o.id} aria-disabled="true">
          <span className="gw-menu-option-label">{o.label} <span className="gw-menu-coming">{L.coming}</span></span>
          {o.description ? <span className="gw-menu-desc">{o.description}</span> : null}
        </button>
      ) : (
        link(o, { className: "gw-menu-item gw-menu-option", "data-option": o.id }, (
          <>
            <span className="gw-menu-option-label">{o.label}{o.href && o.newTab ? <span aria-hidden="true"> ↗</span> : null}</span>
            {o.description ? <span className="gw-menu-desc">{o.description}</span> : null}
          </>
        ))
      )}
    </li>
  );

  return (
    <nav ref={root} className="gw-menu" data-enhance="section-menu" aria-label={L.navLabel} data-testid="section-menu">
      <details className="gw-menu-details" data-testid="section-menu-details">
        <summary className="gw-menu-trigger" aria-controls={panelId} aria-label={name} data-testid="section-menu-trigger">
          <span className="gw-menu-trigger-label" data-testid="section-menu-trigger-label">{shownText}</span>
          <svg className="gw-menu-chevron" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" aria-hidden="true">
            <path d="m6 9 6 6 6-6" />
          </svg>
        </summary>

        {/* Always in the page, also in the built HTML. */}
        <div id={panelId} className={hasSubPages ? "gw-menu-panel" : "gw-menu-panel gw-menu-single"} role="dialog" aria-label={L.goTo} data-testid="section-menu-panel" data-open="false">
          <div className="gw-menu-head">
            <span className="gw-menu-kicker">{L.goTo}</span>
            <button type="button" className="gw-menu-close" data-testid="section-menu-close">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" aria-hidden="true">
                <path d="M6 6l12 12M18 6 6 18" />
              </svg>
              {L.close}
            </button>
          </div>

          <div className="gw-menu-body">
            <div className="gw-menu-col gw-menu-sections">
              <H className="gw-menu-heading">{L.sections}</H>
              <div role="group" aria-label={L.sectionsGroup} data-testid="section-menu-sections" className="gw-menu-list">
                {sections.map((s) => {
                  const props = {
                    className: "gw-menu-item gw-menu-section",
                    "data-section": s.id,
                    "data-current": s.id === currentId ? "true" : undefined,
                    "aria-current": s.id === currentId ? ("page" as const) : undefined,
                  };
                  const inside = (
                    <>
                      <span className="gw-menu-section-label">{s.label}</span>
                      {s.id === currentId ? <span className="gw-menu-here" data-testid="section-menu-here-tag">{L.here}</span> : null}
                      {s.description ? <span className="gw-menu-desc">{s.description}</span> : null}
                    </>
                  );
                  return (
                    <Fragment key={s.id}>
                      {hasNoPage(s) ? <button type="button" {...props}>{inside}</button> : link(s, props, inside)}
                    </Fragment>
                  );
                })}
              </div>
            </div>

            {hasSubPages ? (
              <div className="gw-menu-col" data-testid="section-menu-here">
                {/* One group per section. With the script only the shown one is visible; without it all pages are. */}
                {sections.map((s) => (
                  <div key={s.id} className="gw-menu-group" data-list-for={s.id} data-current={s.id === currentId ? "true" : undefined}>
                    <H className="gw-menu-heading gw-menu-here-heading">
                      {L.inSection(s.label)}
                      {s.id !== currentId ? <span className="gw-menu-hint">{L.previewHint(s.label)}</span> : null}
                    </H>
                    {s.links?.length ? (
                      <>
                        <H2 className="gw-menu-heading gw-menu-list-title">{s.label}</H2>
                        <ul className="gw-menu-options">{s.links.map(option)}</ul>
                      </>
                    ) : s.description ? (
                      <p className="gw-menu-desc gw-menu-only-desc">{s.description}</p>
                    ) : null}
                  </div>
                ))}
              </div>
            ) : null}

            {placed.length ? (
              <div className="gw-menu-col gw-menu-places" data-testid="section-menu-places" hidden={!placed.some(([s]) => s.id === currentId)}>
                {placed.map(([s, places]) => (
                  <div key={s.id} className="gw-menu-places-group" data-places-for={s.id} data-current={s.id === currentId ? "true" : undefined}>
                    <H className="gw-menu-heading">{L.alsoUseful}</H>
                    <ul className="gw-menu-options">{places.map(option)}</ul>
                  </div>
                ))}
              </div>
            ) : null}
          </div>

          <div className="gw-menu-foot">
            <span className="gw-menu-foot-hint">{L.hint}</span>
            {menu.cta ? link(menu.cta, { className: "gw-menu-cta", "data-testid": "section-menu-cta" }, menu.cta.label) : null}
          </div>
        </div>

        {/* The dimmed edge below the header. It needs the script, so CSS shows it only after it. */}
        <div className="gw-menu-scrim" aria-hidden="true" data-testid="section-menu-scrim" />
      </details>
    </nav>
  );
}
