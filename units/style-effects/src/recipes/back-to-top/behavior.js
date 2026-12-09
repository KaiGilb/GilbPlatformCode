/* Back to Top: shows .se-back-to-top inside root after a long scroll; a click goes to the top.
   options.scroller: the scrolling box (default: the page). options.after: pixels before it shows (default 300). */
export function attach(root, options = {}) {
  const button = root.querySelector(".se-back-to-top");
  if (!button) return () => {};
  const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const box = options.scroller ?? null;
  const target = box ?? window;
  const after = options.after ?? 300;
  const y = () => (box ? box.scrollTop : window.scrollY);
  const onScroll = () => button.classList.toggle("se-back-to-top--visible", y() > after);
  const onClick = () => (box ?? window).scrollTo({ top: 0, behavior: reduce ? "auto" : "smooth" });
  target.addEventListener("scroll", onScroll, { passive: true });
  button.addEventListener("click", onClick);
  onScroll();
  return () => {
    target.removeEventListener("scroll", onScroll);
    button.removeEventListener("click", onClick);
    button.classList.remove("se-back-to-top--visible");
  };
}
