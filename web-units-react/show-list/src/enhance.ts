/**
 * The show list's script, plain TypeScript with no framework. It marks the part as live (the style sheet then
 * holds the pictures on one side) and marks the name nearest the middle of the screen, or the one under the
 * pointer or keyboard focus. It moves and writes nothing else.
 */
const KEY = Symbol.for("gw-show-list");
type Marked = HTMLElement & { [KEY]?: () => void };

/** A second call on the same part changes nothing. Returns a function that takes the script off again. */
export function enhanceShowList(root: HTMLElement): () => void {
  const marked = root as Marked;
  if (marked[KEY]) return marked[KEY];
  const items = [...root.querySelectorAll<HTMLElement>(":scope > .gw-list-items > .gw-list-item")];
  const words = items.map((item) => item.querySelector<HTMLElement>(":scope > .gw-list-words")!);
  const pictured = items.map((item) => !!item.querySelector(":scope > .gw-list-figure"));
  if (!pictured.includes(true)) return () => {};
  const view = root.ownerDocument.defaultView!;
  let frame = 0;
  let on = -1;

  const show = (now: number) => {
    if (now < 0 || now === on) return;
    on = now;
    // A name without a picture keeps the one before it.
    let held = pictured.lastIndexOf(true, now);
    if (held < 0) held = pictured.indexOf(true);
    items.forEach((item, i) => {
      item.toggleAttribute("data-on", i === now);
      item.toggleAttribute("data-shown", i === held);
    });
  };
  const at = (node: EventTarget | null) => words.findIndex((w) => w.contains(node as Node));
  const look = () => {
    frame = 0;
    const height = view.innerHeight;
    // Keyboard focus that is still on the screen holds its name.
    const focus = root.ownerDocument.activeElement;
    const i = at(focus);
    if (i >= 0 && focus!.matches(":focus-visible")) {
      const box = words[i]!.getBoundingClientRect();
      if (box.bottom > 0 && box.top < height) return show(i);
    }
    let near = 0;
    let best = Infinity;
    words.forEach((w, j) => {
      const box = w.getBoundingClientRect();
      const far = Math.abs((box.top + box.bottom) / 2 - height / 2);
      if (far < best) [near, best] = [j, far];
    });
    show(near);
  };
  const later = () => {
    frame ||= view.requestAnimationFrame(look);
  };
  const point = (event: Event) => show(at(event.target));

  root.setAttribute("data-live", "");
  look();
  view.addEventListener("scroll", later, { passive: true });
  view.addEventListener("resize", later);
  root.addEventListener("pointerover", point);
  root.addEventListener("focusin", point);

  const off = () => {
    view.removeEventListener("scroll", later);
    view.removeEventListener("resize", later);
    root.removeEventListener("pointerover", point);
    root.removeEventListener("focusin", point);
    if (frame) view.cancelAnimationFrame(frame);
    root.removeAttribute("data-live");
    items.forEach((item) => {
      item.removeAttribute("data-on");
      item.removeAttribute("data-shown");
    });
    delete marked[KEY];
  };
  marked[KEY] = off;
  return off;
}
