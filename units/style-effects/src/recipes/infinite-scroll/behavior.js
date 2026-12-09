/* Infinite Scroll: when .se-infinite-scroll__sentinel comes into view, options.loadMore() runs. It may return a promise; only one load runs at a time.
   options.scroller: the scrolling box the list lives in (default: the page). */
export function attach(root, options = {}) {
  const sentinel = root.querySelector(".se-infinite-scroll__sentinel");
  if (!sentinel || typeof IntersectionObserver === "undefined" || typeof options.loadMore !== "function") return () => {};
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) root.classList.add("se-infinite-scroll--calm"); // new items arrive with no fade
  let busy = false;
  const io = new IntersectionObserver(
    async (entries) => {
      if (busy || !entries.some((e) => e.isIntersecting)) return;
      busy = true;
      root.setAttribute("aria-busy", "true");
      try {
        await options.loadMore();
      } finally {
        busy = false;
        root.removeAttribute("aria-busy");
        // The sentinel may still be in view after the load: look again.
        io.unobserve(sentinel);
        io.observe(sentinel);
      }
    },
    { root: options.scroller ?? null, rootMargin: "0px 0px 80px 0px" },
  );
  io.observe(sentinel);
  return () => {
    io.disconnect();
    root.classList.remove("se-infinite-scroll--calm");
    root.removeAttribute("aria-busy");
  };
}
