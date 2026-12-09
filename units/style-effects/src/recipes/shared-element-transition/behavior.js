/**
 * Shared Element Transition: clicking an item opens the detail view and the item seems to grow into it; the back button
 * reverses that. Uses the browser's view transition, and just switches views where it is missing or motion is reduced.
 * @param {Element} root the element that has the class se-shared-element-transition
 * @param {{ item?: string, detail?: string, back?: string }} [options] class selectors
 * @returns {() => void} detach
 */
export function attach(root, options = {}) {
  const reduce = typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
  const itemSel = options.item ?? ".se-shared-element-transition__item";
  const detailSel = options.detail ?? ".se-shared-element-transition__detail";
  const backSel = options.back ?? ".se-shared-element-transition__back";
  const NAME = "se-shared";
  let from = null;
  const run = (change, done) => {
    if (reduce || typeof document.startViewTransition !== "function") {
      change();
      done();
      return;
    }
    const t = document.startViewTransition(change);
    t.ready.catch(() => {});
    t.finished.then(done, done);
  };
  const onClick = (e) => {
    if (!(e.target instanceof Element)) return;
    const detail = root.querySelector(detailSel);
    if (!detail) return;
    const open = root.hasAttribute("data-se-open");
    const item = e.target.closest(itemSel);
    if (!open && item && root.contains(item)) {
      from = item;
      item.style.viewTransitionName = NAME;
      run(() => {
        item.style.viewTransitionName = "";
        detail.style.viewTransitionName = NAME;
        root.setAttribute("data-se-open", "");
      }, () => {
        detail.style.viewTransitionName = "";
      });
    } else if (open && e.target.closest(backSel)) {
      const back = from;
      detail.style.viewTransitionName = NAME;
      run(() => {
        detail.style.viewTransitionName = "";
        if (back) back.style.viewTransitionName = NAME;
        root.removeAttribute("data-se-open");
      }, () => {
        if (back) back.style.viewTransitionName = "";
      });
    }
  };
  root.addEventListener("click", onClick);
  return () => {
    root.removeEventListener("click", onClick);
    if (from) from.style.viewTransitionName = "";
    const detail = root.querySelector(detailSel);
    if (detail) detail.style.viewTransitionName = "";
  };
}
