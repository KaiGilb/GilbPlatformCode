/* Hide-on-scroll Header: hides .se-hide-on-scroll-header inside root on the way down, shows it on the way up.
   root is the scrolling box, or document.documentElement for the whole page. */
export function attach(root, options = {}) {
  const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const header = root.querySelector(".se-hide-on-scroll-header") ?? document.querySelector(".se-hide-on-scroll-header");
  if (!header) return () => {};
  const page = root === document.documentElement || root === document.body;
  const target = page ? window : root;
  const y = () => (page ? window.scrollY : root.scrollTop);
  const after = options.after ?? 60; // never hide near the top
  let last = y();
  let frame = 0;
  const check = () => {
    frame = 0;
    const now = y();
    if (Math.abs(now - last) < 6) return;
    header.classList.toggle("se-hide-on-scroll-header--hidden", now > last && now > after);
    last = now;
  };
  const onScroll = () => {
    if (!frame) frame = requestAnimationFrame(check);
  };
  target.addEventListener("scroll", onScroll, { passive: true });
  if (reduce) header.style.transition = "none"; // same as the CSS: no slide
  return () => {
    target.removeEventListener("scroll", onScroll);
    cancelAnimationFrame(frame);
    header.classList.remove("se-hide-on-scroll-header--hidden");
    header.style.removeProperty("transition");
  };
}
