/**
 * The sticky split's script, plain TypeScript with no framework. It marks the part as live (the style sheet
 * then gathers the points into the still column, on screens with room for it) and marks the point whose
 * picture is at the middle of the screen. It moves and writes nothing else.
 */
const KEY = Symbol.for("gw-sticky-split");
type Marked = HTMLElement & { [KEY]?: () => void };

/** A second call on the same part changes nothing. Returns a function that takes the script off again. */
export function enhanceStickySplit(root: HTMLElement): () => void {
  const marked = root as Marked;
  if (marked[KEY]) return marked[KEY];
  const items = [...root.querySelectorAll<HTMLElement>(":scope > div > .gw-split-items > .gw-split-item")];
  const rows = [...root.querySelectorAll<HTMLElement>(":scope > div > div > .gw-split-index > .gw-split-point")];
  if (!items.length || rows.length !== items.length) return () => {};
  const view = root.ownerDocument.defaultView!;
  let frame = 0;
  let on = -1;

  const look = () => {
    frame = 0;
    // The last picture whose top has passed the middle of the screen.
    const middle = view.innerHeight / 2;
    let now = 0;
    items.forEach((item, i) => {
      if (item.getBoundingClientRect().top <= middle) now = i;
    });
    if (now === on) return;
    on = now;
    rows.forEach((row, i) => {
      row.toggleAttribute("data-on", i === now);
      items[i]!.toggleAttribute("data-on", i === now);
      const link = row.querySelector("a");
      if (i === now) link?.setAttribute("aria-current", "true");
      else link?.removeAttribute("aria-current");
    });
  };
  const later = () => {
    frame ||= view.requestAnimationFrame(look);
  };

  root.setAttribute("data-live", "");
  look();
  view.addEventListener("scroll", later, { passive: true });
  view.addEventListener("resize", later);

  const off = () => {
    view.removeEventListener("scroll", later);
    view.removeEventListener("resize", later);
    if (frame) view.cancelAnimationFrame(frame);
    root.removeAttribute("data-live");
    rows.forEach((row, i) => {
      row.removeAttribute("data-on");
      items[i]!.removeAttribute("data-on");
      row.querySelector("a")?.removeAttribute("aria-current");
    });
    delete marked[KEY];
  };
  marked[KEY] = off;
  return off;
}
