/**
 * FLIP Animation: when the children of `root` change place, each glides from its old spot to the new one.
 * Call attach(listElement) once. It watches the children being added, removed or reordered in the DOM.
 * @param {Element} root the list element that has the class se-flip
 * @param {object} [options] none yet
 * @returns {() => void} detach
 */
export function attach(root, options = {}) {
  void options;
  if (typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches) return () => {};
  const timers = new Set();
  let spots = new Map();
  const kids = () => Array.from(root.children);
  const snap = () => {
    spots = new Map(kids().map((el) => [el, [el.offsetLeft, el.offsetTop]]));
  };
  const play = () => {
    const moved = [];
    for (const el of kids()) {
      const was = spots.get(el);
      if (!was) continue;
      const dx = was[0] - el.offsetLeft;
      const dy = was[1] - el.offsetTop;
      if (!dx && !dy) continue;
      el.classList.remove("se-flip__moving");
      el.style.transform = `translate(${dx}px, ${dy}px)`;
      moved.push(el);
    }
    if (moved.length) {
      void root.offsetWidth;
      for (const el of moved) {
        el.classList.add("se-flip__moving");
        el.style.transform = "";
        const t = setTimeout(() => {
          el.classList.remove("se-flip__moving");
          timers.delete(t);
        }, 500);
        timers.add(t);
      }
    }
    snap();
  };
  const observer = new MutationObserver(play);
  observer.observe(root, { childList: true });
  addEventListener("resize", snap);
  snap();
  return () => {
    observer.disconnect();
    removeEventListener("resize", snap);
    for (const t of timers) clearTimeout(t);
    timers.clear();
    for (const el of kids()) {
      el.classList.remove("se-flip__moving");
      el.style.transform = "";
    }
  };
}
