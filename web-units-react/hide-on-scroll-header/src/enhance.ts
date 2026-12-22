/**
 * The header's script, plain TypeScript with no framework. CSS does the sticking; the script only follows the
 * direction of scroll. Without it the bar is a solid sticky header. The React component calls it too.
 *
 * State on the <header>: data-past (the top has left the screen), data-solid, data-away (slid away). Focus
 * inside the bar, or an open menu in it, brings it back (in the CSS).
 */
import { browserEnv, createHeaderController, DEFAULT_CONFIG, INPUT_EVENTS, isSolid, type HeaderConfig } from "./headerState";

// A mark on the element itself, shared by every copy of this module on the page.
const KEY = Symbol.for("gw-hide-on-scroll-header");
type Marked = HTMLElement & { [KEY]?: () => void };

/** Makes one header follow the scroll. A second call adds nothing. Returns a function that takes it off. */
export function enhanceHideOnScrollHeader(root: HTMLElement): () => void {
  const marked = root as Marked;
  if (marked[KEY]) return marked[KEY];
  const header = root.querySelector<HTMLElement>(".gw-header");
  const sentinel = root.querySelector(".gw-header-sentinel");
  if (!header) return () => {};

  const config: HeaderConfig = { ...DEFAULT_CONFIG, ...JSON.parse(root.dataset.thresholds || "{}") };
  const overlay = root.hasAttribute("data-overlay");
  const controller = createHeaderController(
    browserEnv(),
    (view) => {
      // Over a hero (overlay) the bar stays clear until a scroll up; in the flow of the page it is solid past the top.
      header.toggleAttribute("data-solid", overlay ? isSolid(view) : view.scrolled);
      header.toggleAttribute("data-past", view.scrolled);
      header.toggleAttribute("data-away", view.hidden);
    },
    config,
  );
  const scroll = () => controller.onScroll();
  const input = () => controller.noteInput();

  root.setAttribute("data-enhanced", "");
  // A page opened in its middle is already past the top: no clear frame first.
  controller.setScrolled(window.scrollY > config.topPx);
  controller.mount();
  window.addEventListener("scroll", scroll, { passive: true });
  for (const type of INPUT_EVENTS) window.addEventListener(type, input, { passive: true, capture: true });
  const observer = sentinel && "IntersectionObserver" in window
    ? new IntersectionObserver(([entry]) => controller.setScrolled(!entry!.isIntersecting))
    : undefined;
  observer?.observe(sentinel!);

  // A link to a place in the page, or focus moving up, must not land under the bar. Only if the site set none.
  const page = document.documentElement.style;
  const padded = !page.scrollPaddingTop;
  if (padded) page.scrollPaddingTop = `${header.offsetHeight}px`;

  const off = () => {
    if (marked[KEY] !== off) return;
    delete marked[KEY];
    window.removeEventListener("scroll", scroll);
    for (const type of INPUT_EVENTS) window.removeEventListener(type, input, { capture: true });
    controller.destroy();
    observer?.disconnect();
    if (padded) page.scrollPaddingTop = "";
    for (const name of ["data-solid", "data-past", "data-away"]) header.removeAttribute(name);
    root.removeAttribute("data-enhanced");
  };
  marked[KEY] = off;
  return off;
}

/** Does the same for every header under `root` that does not have the script yet. */
export function enhanceHideOnScrollHeaders(root: ParentNode = document): () => void {
  const offs = Array.from(root.querySelectorAll<HTMLElement>('[data-enhance="hide-on-scroll-header"]'))
    .filter((el) => !(el as Marked)[KEY])
    .map((el) => enhanceHideOnScrollHeader(el));
  return () => offs.forEach((off) => off());
}
