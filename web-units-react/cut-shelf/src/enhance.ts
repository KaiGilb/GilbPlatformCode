/**
 * The shelf's script, plain TypeScript. Without it the row scrolls sideways with snap points. With it the
 * previous and next buttons appear (when there is something to scroll to) and move the row by one card.
 */
const KEY = Symbol.for("gw-cut-shelf");
type Marked = HTMLElement & { [KEY]?: () => void };

export function enhanceCutShelf(root: HTMLElement): () => void {
  const marked = root as Marked;
  if (marked[KEY]) return marked[KEY];
  const track = root.querySelector<HTMLElement>(".gw-shelf-track");
  const nav = root.querySelector<HTMLElement>(".gw-shelf-nav");
  if (!track || !nav) return () => {};
  const buttons = Array.from(nav.querySelectorAll<HTMLElement>("button"));
  // Where we are heading, so that two quick presses go two cards.
  let want: number | undefined;
  let frame = 0;

  const cards = () => Array.from(track.querySelectorAll<HTMLElement>(".gw-shelf-card"));
  // The scroll position at which each card stands at the margin, no further than the row can go.
  const stops = () => {
    const end = Math.max(0, track.scrollWidth - track.clientWidth);
    const zero = cards()[0]?.offsetLeft ?? 0;
    return { end, at: cards().map((c) => Math.min(end, c.offsetLeft - zero)) };
  };
  const mark = () => {
    frame = 0;
    const { end } = stops();
    if (want !== undefined && Math.abs(track.scrollLeft - want) < 2) want = undefined;
    const x = want ?? track.scrollLeft;
    nav.hidden = end < 2;
    // aria-disabled, not disabled: the button keeps the keyboard's focus at either end.
    for (const b of buttons) b.setAttribute("aria-disabled", String(b.dataset.step === "-1" ? x < 2 : x > end - 2));
  };
  const onClick = (e: Event) => {
    const button = (e.target as Element).closest<HTMLElement>(".gw-shelf-nav button");
    if (!button) return;
    const { end, at } = stops();
    const x = want ?? track.scrollLeft;
    const next = button.dataset.step === "-1" ? [...at].reverse().find((s) => s < x - 2) ?? 0 : at.find((s) => s > x + 2) ?? end;
    const still = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    want = next;
    track.scrollTo({ left: next, behavior: still ? "auto" : "smooth" });
    mark();
  };
  const onScroll = () => {
    frame ||= requestAnimationFrame(mark);
  };
  // A finger or a wheel takes over from where we were heading.
  const own = () => (want = undefined);

  nav.addEventListener("click", onClick);
  track.addEventListener("scroll", onScroll, { passive: true });
  track.addEventListener("pointerdown", own);
  track.addEventListener("wheel", own, { passive: true });
  window.addEventListener("resize", onScroll);
  root.setAttribute("data-enhanced", "");
  mark();

  const off = () => {
    if (marked[KEY] !== off) return;
    cancelAnimationFrame(frame);
    nav.removeEventListener("click", onClick);
    track.removeEventListener("scroll", onScroll);
    track.removeEventListener("pointerdown", own);
    track.removeEventListener("wheel", own);
    window.removeEventListener("resize", onScroll);
    nav.hidden = true;
    for (const b of buttons) b.removeAttribute("aria-disabled");
    root.removeAttribute("data-enhanced");
    delete marked[KEY];
  };
  marked[KEY] = off;
  return off;
}

export function enhanceAllCutShelves(scope: ParentNode = document): () => void {
  const offs = Array.from(scope.querySelectorAll<HTMLElement>('[data-enhance="cut-shelf"]')).map(enhanceCutShelf);
  return () => offs.forEach((off) => off());
}
