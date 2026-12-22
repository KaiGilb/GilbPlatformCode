/**
 * The starter script of the lightbox, plain TypeScript with no framework. It only makes the pictures
 * openable and fetches the viewer (./viewer) when a pointer, a finger or the keyboard focus first reaches
 * one, so a reader who opens nothing pays almost nothing. A click that comes before the viewer has arrived
 * is kept; if the viewer cannot be fetched, the picture's link opens the large file.
 *
 * The part's element carries data-enhance="image-lightbox". It is either one link to a large file
 * (`a[data-lightbox]`), or anything around pictures (an article): every picture in it then opens.
 * `data-lightbox="off"` on a picture, or around it, leaves it out. A picture inside another link is left alone.
 */
import type * as Viewer from "./viewer";

export interface EnhanceOptions {
  /** Where the viewer comes from. Default: the viewer file beside this one. */
  load?: () => Promise<Pick<typeof Viewer, "open" | "close">>;
}

type Marked = HTMLElement & Record<symbol, (() => void) | undefined>;
// A mark on the element itself, shared by every copy of this module on the page.
const KEY = Symbol.for("gw-image-lightbox");
const PART = '[data-enhance="image-lightbox"]';

/** Whether an element is one of the part's own links. */
export const isOurLink = (el: Element) => el.matches("a[data-lightbox]:not([data-lightbox=off])");

/**
 * Whether a picture that is not inside a link opens: it has alt text (with none it is decoration), is not
 * left out, and is not laid out under 24 px on a side (too small to be a target). The layout size is
 * used, so a picture that is still scaling in counts by the size it will have.
 */
export function opens(img: HTMLImageElement): boolean {
  const { offsetWidth: w, offsetHeight: h } = img;
  return !!img.alt.trim() && !img.closest("[data-lightbox=off], a") && !(w && h && (w < 24 || h < 24));
}

/**
 * Turns one part element on. A second call adds nothing. A link inside an article that has the script
 * is left to the article, so that all its pictures form one set. Returns a function that takes it off.
 */
export function enhanceImageLightbox(root: HTMLElement, options: EnhanceOptions = {}): () => void {
  const marked = root as Marked;
  const had = marked[KEY];
  if (had) return had;
  if (root.parentElement?.closest(PART)) return () => {};

  const load = options.load ?? (() => import("./viewer"));
  let coming: ReturnType<typeof load> | undefined;
  let viewer: Awaited<ReturnType<typeof load>> | undefined;
  let waiting = false;
  const fetchViewer = () => (coming ??= load().then((m) => (viewer = m)));
  const single = isOurLink(root);

  /** The thing a press on `target` would open: our link, or a picture of ours. */
  const find = (target: EventTarget | null): HTMLElement | null => {
    if (!(target instanceof Element)) return null;
    const link = target.closest("a");
    if (link) return isOurLink(link) && root.contains(link) ? link : null;
    const img = target.closest("img");
    return img && !single && root.contains(img) && opens(img) ? img : null;
  };
  const warm = (event: Event) => {
    if (find(event.target)) fetchViewer().catch(() => {});
  };
  const press = (event: Event) => {
    const e = event as MouseEvent & KeyboardEvent;
    const el = find(e.target);
    if (!el || e.defaultPrevented || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
    // A click: the main button only. A key: Enter or Space (a link already turns Enter into a click).
    if (e.type === "click" ? e.button : e.key !== " " && (e.key !== "Enter" || el.tagName === "A")) return;
    e.preventDefault();
    if (waiting) return;
    waiting = true;
    const byKey = e.type !== "click" || !e.detail;
    fetchViewer().then(
      (v) => {
        waiting = false;
        if (root.isConnected) v.open(el, root, byKey);
      },
      () => {
        const img = el as HTMLImageElement & HTMLAnchorElement;
        location.assign(img.href || img.dataset.full || img.currentSrc || img.src);
      },
    );
  };

  /** Pictures that are not links of their own are given the role, a tab stop and a name that says what they do. */
  const mark = () => {
    let open = "open larger";
    try {
      open = JSON.parse(root.dataset.words ?? "{}").open ?? open;
    } catch {
      // Unreadable words: the English one.
    }
    for (const img of root.querySelectorAll("img")) {
      sizes?.observe(img);
      const on = opens(img);
      if (on === img.hasAttribute("data-gw-open")) continue;
      for (const [name, value] of [["data-gw-open", ""], ["role", "link"], ["tabindex", "0"], ["aria-haspopup", "dialog"], ["aria-label", `${img.alt.trim()}, ${open}`]] as const) {
        if (on) img.setAttribute(name, value);
        else img.removeAttribute(name);
      }
    }
  };
  const sizes = !single && typeof ResizeObserver !== "undefined" ? new ResizeObserver(() => mark()) : null;
  const changes = single ? null : new MutationObserver(() => mark());
  const events = [["pointerover", warm], ["pointerdown", warm], ["focusin", warm], ["click", press], ["keydown", press]] as const;
  for (const [type, fn] of events) root.addEventListener(type, fn, { passive: fn === warm });
  if (!single) {
    mark();
    changes!.observe(root, { childList: true, subtree: true, attributes: true, attributeFilter: ["alt", "data-lightbox", "href"] });
  }
  root.setAttribute("data-gw-ready", "");

  return (marked[KEY] = () => {
    for (const [type, fn] of events) root.removeEventListener(type, fn);
    changes?.disconnect();
    sizes?.disconnect();
    for (const img of root.querySelectorAll("img[data-gw-open]")) {
      for (const name of ["data-gw-open", "role", "tabindex", "aria-haspopup", "aria-label"]) img.removeAttribute(name);
    }
    viewer?.close(root);
    root.removeAttribute("data-gw-ready");
    delete marked[KEY];
  });
}

/** Does the same for every lightbox part under `scope` that does not have the script yet. */
export function enhanceImageLightboxes(scope: ParentNode = document): () => void {
  const offs = Array.from(scope.querySelectorAll<HTMLElement>(PART))
    .filter((el) => !(el as Marked)[KEY])
    .map((el) => enhanceImageLightbox(el));
  return () => offs.forEach((off) => off());
}
