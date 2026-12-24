/**
 * The strip's script, plain TypeScript. Without it the strip stands still and scrolls sideways. With it the
 * strip moves at an even speed, a pause button appears, and nothing moves for a visitor who asks for
 * reduced motion. The pointer and the keyboard's focus also hold it still (in the style sheet).
 */
const KEY = Symbol.for("gw-slow-strip");
type Marked = HTMLElement & { [KEY]?: () => void };

export function enhanceSlowStrip(root: HTMLElement): () => void {
  const marked = root as Marked;
  if (marked[KEY]) return marked[KEY];
  const set = root.querySelector<HTMLElement>(".gw-strip-set");
  const button = root.querySelector<HTMLElement>(".gw-strip-pause");
  const view = root.querySelector<HTMLElement>(".gw-strip-view");
  if (!set || !button || !view) return () => {};
  const still = window.matchMedia?.("(prefers-reduced-motion: reduce)");

  const fit = () => {
    const on = !still?.matches;
    button.hidden = !on;
    if (on) {
      root.setAttribute("data-moving", "");
      view.scrollLeft = 0;
      // One round is one set's width, at the same speed on every screen.
      const speed = Number(root.dataset.speed) || 40;
      if (set.offsetWidth) root.style.setProperty("--gw-strip-time", `${set.offsetWidth / speed}s`);
    } else root.removeAttribute("data-moving");
  };
  const show = (paused: boolean) => {
    root.toggleAttribute("data-paused", paused);
    button.setAttribute("aria-label", (paused ? button.dataset.play : button.dataset.pause) ?? "");
  };
  const toggle = () => show(!root.hasAttribute("data-paused"));

  button.addEventListener("click", toggle);
  window.addEventListener("resize", fit);
  still?.addEventListener?.("change", fit);
  fit();
  // Words are wider or narrower once their typeface has arrived.
  document.fonts?.ready.then(() => marked[KEY] === off && fit());

  const off = () => {
    if (marked[KEY] !== off) return;
    button.removeEventListener("click", toggle);
    window.removeEventListener("resize", fit);
    still?.removeEventListener?.("change", fit);
    show(false);
    button.hidden = true;
    root.removeAttribute("data-moving");
    root.style.removeProperty("--gw-strip-time");
    delete marked[KEY];
  };
  marked[KEY] = off;
  return off;
}

export function enhanceAllSlowStrips(scope: ParentNode = document): () => void {
  const offs = Array.from(scope.querySelectorAll<HTMLElement>('[data-enhance="slow-strip"]')).map(enhanceSlowStrip);
  return () => offs.forEach((off) => off());
}
