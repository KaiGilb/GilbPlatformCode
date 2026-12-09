/* Toast Notifications behavior: the region listens for a "se-toast" event and shows a message that leaves by itself.
   Call it from anywhere: region.dispatchEvent(new CustomEvent("se-toast", { detail: { message: "Saved" } })).
   Options: { duration: 4000 } in ms. A toast waits while the pointer or focus is on it. */
export function attach(root, options = {}) {
  const reduce = typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
  const duration = options.duration || 4000;
  const timers = new Set();
  root.setAttribute("role", "status");
  root.setAttribute("aria-live", "polite");
  const remove = (el) => {
    const gone = () => el.remove();
    el.classList.add("se-toast-notifications__toast--leaving");
    if (reduce) gone();
    else timers.add(setTimeout(gone, 260));
  };
  const show = (message) => {
    const el = document.createElement("div");
    el.className = "se-toast-notifications__toast";
    const text = document.createElement("span");
    text.className = "se-toast-notifications__text";
    text.textContent = message;
    const x = document.createElement("button");
    x.type = "button";
    x.className = "se-toast-notifications__close";
    x.setAttribute("aria-label", "Dismiss");
    x.textContent = "×";
    el.append(text, x);
    let timer = 0;
    const arm = () => { clearTimeout(timer); timer = setTimeout(() => remove(el), duration); timers.add(timer); };
    x.addEventListener("click", () => { clearTimeout(timer); remove(el); });
    el.addEventListener("pointerenter", () => clearTimeout(timer));
    el.addEventListener("focusin", () => clearTimeout(timer));
    el.addEventListener("pointerleave", arm);
    el.addEventListener("focusout", arm);
    root.appendChild(el);
    arm();
  };
  const onToast = (e) => { if (e.detail && e.detail.message) show(String(e.detail.message)); };
  root.addEventListener("se-toast", onToast);
  return () => {
    root.removeEventListener("se-toast", onToast);
    for (const t of timers) clearTimeout(t);
    timers.clear();
    root.replaceChildren();
  };
}
