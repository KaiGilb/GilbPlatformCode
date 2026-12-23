/**
 * The section menu's script, plain TypeScript with no framework. Without it the menu is plain HTML: a native
 * <details> whose <summary> opens a panel of links. With it the menu opens on hover, previews, traps Tab and
 * closes four ways. The React component calls it too, so a web app and a built page run the same code.
 *
 * All state lives in the markup (data-open, data-previewing, data-preview, data-shown, inert), and it
 * reads the markup each time, so it keeps working when a web app redraws the current section.
 * It never reads or writes the address.
 */

/** How long the pointer must rest on a section before its pages are previewed. */
export const HOVER_INTENT_MS = 120;
/** A click this soon after a hover opened the menu is the same gesture, not a request to close. */
export const HOVER_CLICK_GRACE_MS = 600;
const FADE_MS = 90;

/** Takes the script off again when called; `show` and `close` open and close the menu. */
export type SectionMenuHandle = (() => void) & { show: () => void; close: (restoreFocus?: boolean) => void };

// A mark on the element itself, shared by every copy of this module on the page.
const KEY = Symbol.for("gw-section-menu");
type Marked = HTMLElement & { [KEY]?: SectionMenuHandle };

const media = (query: string) => !!window.matchMedia?.(query).matches;
const flag = (el: Element, name: string, on: boolean) => (on ? el.setAttribute(name, "true") : el.removeAttribute(name));

/**
 * Takes over one menu. A second call on the same element changes nothing and returns the same handle.
 * A panel the visitor opened before this ran stays open; a pointer already resting on the button opens it.
 * Sends the events `gw-menu-open` ({ open }) and `gw-menu-navigate` ({ id }) from the element.
 */
export function enhanceSectionMenu(root: HTMLElement): SectionMenuHandle {
  const marked = root as Marked;
  if (marked[KEY]) return marked[KEY];
  const q = (s: string) => root.querySelector<HTMLElement>(s);
  const all = (s: string, from: ParentNode = root) => Array.from(from.querySelectorAll<HTMLElement>(s));
  const details = q("details") as HTMLDetailsElement | null;
  const trigger = q("summary");
  const panel = q(".gw-menu-panel");
  if (!details || !trigger || !panel) return Object.assign(() => {}, { show() {}, close() {} });

  let open = false;
  let picked: string | undefined;
  let hoverOpenedAt = 0;
  let hoverTimer: ReturnType<typeof setTimeout> | undefined;
  let fadeTimer: ReturnType<typeof setTimeout> | undefined;
  const narrow = window.matchMedia?.("(max-width: 599.98px)");

  const sections = () => all("[data-section]");
  const section = (id: string | undefined) => sections().find((s) => s.dataset.section === id);
  const here = () => q("[data-section][data-current]")?.dataset.section;
  // On a phone only a tap on a section with no page of its own (a button) changes what is shown.
  const shown = () => {
    const p = section(picked);
    return p && (!narrow?.matches || p.tagName === "BUTTON") ? picked : here();
  };
  const shownList = () => all("[data-list-for]").find((g) => g.dataset.listFor === shown());
  const clearHover = () => clearTimeout(hoverTimer);

  const render = () => {
    const id = shown();
    for (const s of sections()) {
      flag(s, "data-previewing", s.dataset.section === id);
      flag(s, "data-preview", s.dataset.section === id && id !== here());
    }
    for (const g of all("[data-list-for]")) flag(g, "data-shown", g.dataset.listFor === id);
    let places = false;
    for (const g of all("[data-places-for]")) {
      const on = g.dataset.placesFor === id;
      flag(g, "data-shown", on);
      places ||= on;
    }
    const column = q(".gw-menu-places");
    if (column) column.hidden = !places;
  };

  const preview = (id: string | undefined) => {
    picked = id;
    render();
  };

  const state = () => {
    panel.dataset.open = String(open);
    panel.setAttribute("aria-hidden", String(!open));
    panel.toggleAttribute("inert", !open);
    trigger.setAttribute("aria-expanded", String(open));
  };

  const emit = (name: string, detail: object) => root.dispatchEvent(new CustomEvent(name, { detail, bubbles: true }));

  // The Tab order: Close, every section (the previewed one followed by its pages and places), the call to
  // action. The DOM order cannot say that, because the pages sit in the next column.
  const focusables = (withComing: boolean) => {
    const usable = (from?: ParentNode | null) =>
      from ? all(withComing ? "a[href], button" : "a[href], button:not([aria-disabled])", from) : [];
    const after = [...usable(shownList()), ...usable(q("[data-places-for][data-shown]"))];
    const order = usable(q(".gw-menu-head"));
    for (const s of sections()) order.push(s, ...(s.dataset.section === shown() ? after : []));
    return order.concat(usable(q(".gw-menu-foot")));
  };

  const onDocumentKey = (e: KeyboardEvent) => {
    if (e.key === "Escape") {
      e.preventDefault();
      close();
    }
    if (e.key !== "Tab") return;
    e.preventDefault();
    const usable = focusables(false);
    const active = document.activeElement as HTMLElement;
    // A coming entry the arrows landed on is not a Tab stop: step from its place in the order.
    const order = focusables(true);
    const from = order.indexOf(active);
    const step = e.shiftKey ? -1 : 1;
    for (let k = 1; from >= 0 && k <= order.length; k++) {
      const next = order[(from + step * k + order.length * k) % order.length]!;
      if (usable.includes(next)) return next.focus();
    }
    usable[0]?.focus();
  };

  const set = (next: boolean) => {
    if (next === open) return;
    open = next;
    state();
    clearTimeout(fadeTimer);
    panel.removeAttribute("data-closing");
    if (open) {
      // <details> is open exactly while the menu is, so the button never reads "expanded" on a closed menu.
      details.open = true;
      document.addEventListener("keydown", onDocumentKey);
      // Focus lands on the section you are on, so arrows and Tab start from "You are here".
      (q("[data-section][data-current]") ?? focusables(false)[0])?.focus({ preventScroll: true });
    } else {
      document.removeEventListener("keydown", onDocumentKey);
      if (media("(prefers-reduced-motion: reduce)")) details.open = false;
      else {
        // Stays rendered for the 90 ms fade; already inert.
        panel.setAttribute("data-closing", "");
        fadeTimer = setTimeout(() => {
          panel.removeAttribute("data-closing");
          details.open = false;
        }, FADE_MS);
      }
    }
    emit("gw-menu-open", { open });
  };

  function show() {
    // Each opening starts from where you are.
    preview(here());
    set(true);
  }
  function close(restoreFocus = true) {
    clearHover();
    set(false);
    if (restoreFocus) trigger!.focus({ preventScroll: true });
  }
  const hoverOpen = () => {
    if (!open && media("(hover: hover) and (pointer: fine)")) {
      hoverOpenedAt = Date.now();
      show();
    }
  };

  const onClick = (e: Event) => {
    const t = e.target as Element;
    if (trigger.contains(t)) {
      // The native toggle is stopped; from here the script decides.
      e.preventDefault();
      if (!open) show();
      else if (Date.now() - hoverOpenedAt >= HOVER_CLICK_GRACE_MS) close();
      return;
    }
    if (t.closest(".gw-menu-close, .gw-menu-scrim")) return close();
    const link = t.closest<HTMLElement>("[data-section], [data-option], .gw-menu-cta");
    if (!link || link.hasAttribute("aria-disabled")) return;
    // A section with no page of its own has nowhere to go: show its pages.
    if (link.dataset.section && link.tagName === "BUTTON") return preview(link.dataset.section);
    close();
    emit("gw-menu-navigate", { id: link.dataset.section ?? link.dataset.option ?? "cta" });
  };

  // pointerover and pointerout with `relatedTarget` outside stand for enter and leave, on one listener.
  const entered = (e: PointerEvent, selector: string) => {
    const el = (e.target as Element).closest<HTMLElement>(selector);
    return el && !el.contains(e.relatedTarget as Node) ? el : null;
  };
  const onOver = (e: PointerEvent) => {
    if (e.pointerType === "mouse" && entered(e, "summary")) hoverOpen();
    const s = entered(e, "[data-section]");
    if (s && !narrow?.matches) {
      clearHover();
      hoverTimer = setTimeout(preview, HOVER_INTENT_MS, s.dataset.section);
    }
  };
  const onOut = (e: PointerEvent) => {
    if (entered(e, ".gw-menu-sections")) clearHover();
  };

  const onFocus = (e: Event) => {
    const s = (e.target as Element).closest<HTMLElement>("[data-section]");
    if (s && !narrow?.matches) preview(s.dataset.section);
  };

  // A site's own styles may draw the pages left of the sections. The columns are compared as they are
  // drawn now; in one column they start at the same place.
  const drawnLeft = (inside: Element) => {
    const own = inside.closest(".gw-menu-col");
    const main = q(".gw-menu-sections");
    return !!own && !!main && own.getBoundingClientRect().left < main.getBoundingClientRect().left;
  };

  // Up, Down, Home and End move between sections; the arrow that points at the pages (Right, or Left when
  // they are drawn on the left) goes into them, and the other comes back.
  const onKey = (e: KeyboardEvent) => {
    const t = (e.target as Element).closest<HTMLElement>("[data-section], [data-option]");
    if (!t) return;
    let to: HTMLElement | null | undefined;
    if (t.dataset.section) {
      const list = sections();
      const i = list.indexOf(t);
      to =
        e.key === "ArrowDown" ? list[(i + 1) % list.length]
        : e.key === "ArrowUp" ? list[(i - 1 + list.length) % list.length]
        : e.key === "Home" ? list[0]
        : e.key === "End" ? list[list.length - 1]
        : undefined;
      if (to) preview(to.dataset.section);
      else {
        const first = shownList()?.querySelector<HTMLElement>("[data-option]");
        if (first && e.key === (drawnLeft(first) ? "ArrowLeft" : "ArrowRight")) to = first;
      }
    } else {
      const items = all("[data-option]", t.closest("ul")!);
      const i = items.indexOf(t);
      to = e.key === (drawnLeft(t) ? "ArrowRight" : "ArrowLeft") ? section(shown()) : e.key === "ArrowDown" ? items[i + 1] : e.key === "ArrowUp" ? items[i - 1] : undefined;
    }
    if (to) {
      e.preventDefault();
      to.focus();
    }
  };

  // The browser itself may open <details> (a link to the panel's id, find in page): shut it again.
  const onToggle = () => {
    const want = open || panel.hasAttribute("data-closing");
    if (details.open !== want) details.open = want;
  };
  // Crossing to or from the phone width changes which pages are shown.
  const onWidth = () => render();

  const listen = (on: boolean) => {
    const f = on ? "addEventListener" : "removeEventListener";
    root[f]("click", onClick);
    root[f]("pointerover", onOver as EventListener);
    root[f]("pointerout", onOut as EventListener);
    root[f]("focusin", onFocus);
    root[f]("keydown", onKey as EventListener);
    details[f]("toggle", onToggle);
    narrow?.[f]?.("change", onWidth);
  };

  const handle: SectionMenuHandle = Object.assign(
    () => {
      if (marked[KEY] !== handle) return;
      clearHover();
      clearTimeout(fadeTimer);
      listen(false);
      document.removeEventListener("keydown", onDocumentKey);
      delete marked[KEY];
      // Back to the plain HTML menu. An open menu stays open as a plain <details>.
      details.open = open;
      root.removeAttribute("data-enhanced");
      for (const name of ["aria-haspopup", "aria-expanded"]) trigger.removeAttribute(name);
      for (const name of ["aria-modal", "aria-hidden", "inert", "data-closing"]) panel.removeAttribute(name);
      panel.dataset.open = "false";
      for (const s of sections()) for (const name of ["data-previewing", "data-preview"]) s.removeAttribute(name);
      for (const g of all("[data-shown]")) g.removeAttribute("data-shown");
      const column = q(".gw-menu-places");
      if (column) column.hidden = !q("[data-places-for][data-current]");
    },
    { show, close },
  );
  marked[KEY] = handle;

  // What the visitor did before the script ran is carried over: <details> says whether they opened it.
  const openedBefore = details.open;
  let resting = false;
  try {
    resting = trigger.matches(":hover");
  } catch {
    // A browser that cannot answer :hover carries no hover over.
  }
  root.setAttribute("data-enhanced", "");
  trigger.setAttribute("aria-haspopup", "dialog");
  panel.setAttribute("aria-modal", "true");
  state();
  render();
  listen(true);
  if (openedBefore) show();
  else if (resting) hoverOpen();
  return handle;
}

/** Does the same for every section menu under `root` that does not have the script yet. */
export function enhanceSectionMenus(root: ParentNode = document): () => void {
  const offs = Array.from(root.querySelectorAll<HTMLElement>('[data-enhance="section-menu"]'))
    .filter((el) => !(el as Marked)[KEY])
    .map((el) => enhanceSectionMenu(el));
  return () => offs.forEach((off) => off());
}
