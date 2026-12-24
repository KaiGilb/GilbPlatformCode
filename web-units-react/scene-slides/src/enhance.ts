/**
 * The scene row's script, plain TypeScript. Without it the row scrolls sideways with snap points and the
 * dots are links. With it the arrows appear, the dot of the scene in view is marked, dots and arrows move
 * only the row (not the page), and the arrow keys, Home and End step through the scenes.
 */
const KEY = Symbol.for("gw-scene-slides");
type Marked = HTMLElement & { [KEY]?: () => void };

export function enhanceSceneSlides(root: HTMLElement): () => void {
  const marked = root as Marked;
  if (marked[KEY]) return marked[KEY];
  const track = root.querySelector<HTMLElement>(".gw-slides-track");
  const controls = root.querySelector<HTMLElement>(".gw-slides-controls");
  if (!track || !controls) return () => {};
  const find = (s: string) => Array.from(root.querySelectorAll<HTMLElement>(s));
  const scenes = () => find(".gw-slides-scene");
  const arrows = find(".gw-slides-arrow");
  // Where we are heading, so that two quick presses go two scenes.
  let want: number | undefined;
  let frame = 0;

  const offset = (el: HTMLElement) =>
    el.getBoundingClientRect().left - track.getBoundingClientRect().left - (parseFloat(getComputedStyle(track).paddingLeft) || 0);
  const nearest = () => {
    const all = scenes().map((el) => Math.abs(offset(el)));
    return all.indexOf(Math.min(...all));
  };

  const mark = () => {
    frame = 0;
    const at = nearest();
    if (at === want) want = undefined;
    const i = want ?? at;
    find(".gw-slides-dot").forEach((d, k) => (k === i ? d.setAttribute("aria-current", "true") : d.removeAttribute("aria-current")));
    // aria-disabled, not disabled: the button keeps the keyboard's focus at either end.
    for (const a of arrows)
      a.setAttribute("aria-disabled", String(a.dataset.step === "-1" ? i <= 0 : i >= scenes().length - 1));
  };

  const go = (i: number) => {
    const all = scenes();
    const n = Math.max(0, Math.min(all.length - 1, i));
    const still = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    want = n;
    // scrollTo, not scrollBy: a relative scroll stops at every scene that has scroll-snap-stop.
    track.scrollTo({ left: track.scrollLeft + offset(all[n]!), behavior: still ? "auto" : "smooth" });
    mark();
  };

  const onClick = (e: Event) => {
    const t = e.target as Element;
    const arrow = t.closest<HTMLElement>(".gw-slides-arrow");
    if (arrow) return go((want ?? nearest()) + Number(arrow.dataset.step));
    const dot = t.closest(".gw-slides-dot");
    const m = e as MouseEvent;
    if (!dot || m.metaKey || m.ctrlKey || m.shiftKey) return;
    e.preventDefault();
    go(find(".gw-slides-dot").indexOf(dot as HTMLElement));
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    const i = want ?? nearest();
    const to = { ArrowRight: i + 1, ArrowLeft: i - 1, Home: 0, End: scenes().length - 1 }[e.key];
    if (to === undefined) return;
    e.preventDefault();
    go(to);
  };
  const onScroll = () => {
    frame ||= requestAnimationFrame(mark);
  };
  // A finger or a wheel takes over from where we were heading.
  const own = () => (want = undefined);

  root.addEventListener("click", onClick);
  root.addEventListener("keydown", onKey);
  track.addEventListener("scroll", onScroll, { passive: true });
  track.addEventListener("pointerdown", own);
  track.addEventListener("wheel", own, { passive: true });
  for (const a of arrows) a.hidden = false;
  root.setAttribute("data-enhanced", "");
  mark();

  const off = () => {
    if (marked[KEY] !== off) return;
    cancelAnimationFrame(frame);
    root.removeEventListener("click", onClick);
    root.removeEventListener("keydown", onKey);
    track.removeEventListener("scroll", onScroll);
    track.removeEventListener("pointerdown", own);
    track.removeEventListener("wheel", own);
    for (const a of arrows) {
      a.hidden = true;
      a.removeAttribute("aria-disabled");
    }
    for (const d of find(".gw-slides-dot")) d.removeAttribute("aria-current");
    root.removeAttribute("data-enhanced");
    delete marked[KEY];
  };
  marked[KEY] = off;
  return off;
}

export function enhanceAllSceneSlides(scope: ParentNode = document): () => void {
  const offs = Array.from(scope.querySelectorAll<HTMLElement>('[data-enhance="scene-slides"]')).map(enhanceSceneSlides);
  return () => offs.forEach((off) => off());
}
