/* Scrollytelling: the step in the middle of the screen becomes active, and its number goes into --se-scrollytelling-step on root.
   options.scroller: the scrolling box the steps live in (default: the page). */
export function attach(root, options = {}) {
  const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const steps = Array.from(root.querySelectorAll(".se-scrollytelling__step"));
  if (reduce) root.classList.add("se-scrollytelling--still"); // the picture changes with no easing (the CSS also stops its transitions)
  if (typeof IntersectionObserver === "undefined" || steps.length === 0) return () => {};
  const io = new IntersectionObserver(
    (entries) => {
      for (const en of entries) {
        if (!en.isIntersecting) continue;
        steps.forEach((s) => s.classList.toggle("se-scrollytelling__step--active", s === en.target));
        root.style.setProperty("--se-scrollytelling-step", String(steps.indexOf(en.target)));
      }
    },
    { root: options.scroller ?? null, rootMargin: "-45% 0px -45% 0px" },
  );
  steps.forEach((s) => io.observe(s));
  return () => {
    io.disconnect();
    root.classList.remove("se-scrollytelling--still");
    root.style.removeProperty("--se-scrollytelling-step");
    steps.forEach((s) => s.classList.remove("se-scrollytelling__step--active"));
  };
}
