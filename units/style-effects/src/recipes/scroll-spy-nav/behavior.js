/* Scroll Spy Nav: marks the link of the section you are reading with aria-current="location".
   attach(nav, { root }) : root is the scrolling box (default: the page). Returns detach. */
export function attach(nav, options = {}) {
  const reduce = typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
  const links = Array.from(nav.querySelectorAll('a[href^="#"]'));
  const doc = nav.ownerDocument;
  const pairs = links
    .map((a) => [a, doc.getElementById(decodeURIComponent(a.getAttribute("href").slice(1)))])
    .filter(([, s]) => s);
  if (!pairs.length || typeof IntersectionObserver !== "function") return () => {};
  if (reduce) nav.setAttribute("data-se-calm", "");
  const visible = new Set();
  const mark = () => {
    // The first visible section in page order wins.
    const hit = pairs.find(([, s]) => visible.has(s)) ?? null;
    for (const [a] of pairs) {
      if (hit && hit[0] === a) a.setAttribute("aria-current", "location");
      else a.removeAttribute("aria-current");
    }
  };
  const io = new IntersectionObserver(
    (entries) => {
      for (const e of entries) (e.isIntersecting ? visible.add(e.target) : visible.delete(e.target));
      mark();
    },
    { root: options.root ?? null, rootMargin: "-30% 0px -60% 0px", threshold: 0 },
  );
  for (const [, s] of pairs) io.observe(s);
  return () => {
    io.disconnect();
    nav.removeAttribute("data-se-calm");
    for (const [a] of pairs) a.removeAttribute("aria-current");
  };
}
