/**
 * The shimmer's script, plain TypeScript with no framework. CSS can tie an effect to the scroll position but
 * cannot play one pass, once, the first time a heading is seen; this does that and nothing else. The heading
 * is readable without it.
 */
const KEY = Symbol.for("gw-shimmer-headline");
type Marked = HTMLElement & { [KEY]?: () => void };
const RUN = "gw-shimmer-run";

/**
 * Arms one heading. A second call on it does nothing more. Returns a function that takes it off again.
 */
export function enhanceShimmerHeadline(el: HTMLElement): () => void {
  const marked = el as Marked;
  if (marked[KEY]) return marked[KEY];
  if (!("IntersectionObserver" in window) || window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) {
    return () => {};
  }
  let start: ReturnType<typeof setTimeout> | undefined;
  let net: ReturnType<typeof setTimeout> | undefined;
  const settle = () => {
    clearTimeout(net);
    el.classList.remove(RUN);
  };
  const onEnd = (event: AnimationEvent) => {
    if (event.target === el && event.animationName === "gw-shimmer-sweep") settle();
  };
  const observer = new IntersectionObserver(
    (entries) => {
      if (!entries.some((entry) => entry.isIntersecting)) return;
      observer.disconnect();
      start = setTimeout(() => {
        el.classList.add(RUN);
        // If the end of the animation is never reported, the text is made plain anyway.
        net = setTimeout(settle, 3800);
      }, 220);
    },
    { rootMargin: "0px 0px -8% 0px", threshold: 0.05 },
  );
  el.addEventListener("animationend", onEnd);
  observer.observe(el);
  marked[KEY] = () => {
    observer.disconnect();
    clearTimeout(start);
    settle();
    el.removeEventListener("animationend", onEnd);
    delete marked[KEY];
  };
  return marked[KEY];
}

/** Arms every shimmer headline under `root` that is not armed yet. */
export function enhanceShimmerHeadlines(root: ParentNode = document): () => void {
  const offs = Array.from(root.querySelectorAll<HTMLElement>('[data-enhance="shimmer-headline"]'))
    .filter((el) => !(el as Marked)[KEY])
    .map((el) => enhanceShimmerHeadline(el));
  return () => offs.forEach((off) => off());
}
