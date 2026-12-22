/**
 * The mega menu's script, plain TypeScript with no framework. Without it the menu already works: it is a native
 * popover, so the host's `popovertarget` button opens it, and Escape, Close and the band below it close it, with
 * the browser giving the focus back. With the script, focus goes to the first link on opening, Tab stays in the
 * sheet, a link or the sheet's empty space closes it, and the page behind does not scroll. The React component
 * calls it too. It sends `gw-mega-close` ({ reason }) from the element.
 */
import { FOCUSABLE_SELECTOR, nextFocusIndex } from "./focusTrap";

export type CloseReason = "esc" | "outside" | "link" | "button";

// A mark on the element itself, shared by every copy of this module on the page.
const KEY = Symbol.for("gw-mega-menu");
type Marked = HTMLElement & { [KEY]?: () => void };

/** Takes over one menu. A second call adds nothing. Returns a function that takes it off. */
export function enhanceMegaMenu(root: HTMLElement): () => void {
  const marked = root as Marked;
  if (marked[KEY]) return marked[KEY];
  const sheet = root.querySelector<HTMLElement>(".gw-mega-sheet");
  if (!sheet) return () => {};

  let isOpen = false;
  // A close the script did not see coming is the browser's own (Escape, or the back gesture).
  let reason: CloseReason = "esc";
  let overflow = "";
  const items = () => Array.from(sheet.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR));
  const hide = (why: CloseReason) => {
    reason = why;
    root.hidePopover();
  };

  const onKey = (e: KeyboardEvent) => {
    if (e.key === "Escape") {
      e.preventDefault();
      return hide("esc");
    }
    if (e.key !== "Tab") return;
    const list = items();
    const active = document.activeElement as HTMLElement;
    const inside = sheet.contains(active);
    const at = list.indexOf(active);
    // Only the first and last destinations are edges; a control that is not one keeps the browser's Tab.
    if (inside && at !== (e.shiftKey ? 0 : list.length - 1)) return;
    const to = list[nextFocusIndex(list, inside ? at : -1, e.shiftKey)];
    if (to) {
      e.preventDefault();
      to.focus();
    }
  };

  const set = (next: boolean) => {
    if (next === isOpen) return;
    isOpen = next;
    if (next) {
      reason = "esc";
      overflow = document.body.style.overflow;
      document.body.style.overflow = "hidden";
      window.addEventListener("keydown", onKey);
      items()[0]?.focus();
    } else {
      document.body.style.overflow = overflow;
      window.removeEventListener("keydown", onKey);
      root.dispatchEvent(new CustomEvent("gw-mega-close", { detail: { reason }, bubbles: true }));
    }
  };
  const onToggle = (e: Event) => set((e as ToggleEvent).newState === "open");

  const onClick = (e: Event) => {
    const t = e.target as Element;
    if (t.closest("a[href]")) hide("link");
    // Close and the band below the sheet are popover buttons: the browser closes; only say why.
    else if (t.closest(".gw-mega-close")) reason = "button";
    else if (t.closest(".gw-mega-catcher")) reason = "outside";
    else if (t.matches(".gw-mega-sheet, .gw-mega-nav, .gw-mega-body")) hide("outside");
  };

  const off = () => {
    if (marked[KEY] !== off) return;
    delete marked[KEY];
    root.removeEventListener("toggle", onToggle);
    root.removeEventListener("click", onClick, true);
    if (isOpen) {
      document.body.style.overflow = overflow;
      window.removeEventListener("keydown", onKey);
    }
    sheet.removeAttribute("aria-modal");
  };
  marked[KEY] = off;
  sheet.setAttribute("aria-modal", "true");
  root.addEventListener("toggle", onToggle);
  // Capture, so the reason is noted before the browser closes the popover.
  root.addEventListener("click", onClick, true);
  // Opened before the script ran.
  try {
    set(root.matches(":popover-open"));
  } catch {
    // No popover support: the links are simply part of the page.
  }
  return off;
}

/** Does the same for every mega menu under `root` that does not have the script yet. */
export function enhanceMegaMenus(root: ParentNode = document): () => void {
  const offs = Array.from(root.querySelectorAll<HTMLElement>('[data-enhance="mega-menu"]'))
    .filter((el) => !(el as Marked)[KEY])
    .map((el) => enhanceMegaMenu(el));
  return () => offs.forEach((off) => off());
}
