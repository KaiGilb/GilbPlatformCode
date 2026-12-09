/* Undo Pattern behavior: a [data-se-delete] button hides its row and shows the bar with Undo. After the wait the
   delete is final and "se-undo-commit" is sent with the row; Undo before that brings the row back.
   Options: { wait: 5000 } in ms. */
export function attach(root, options = {}) {
  const reduce = typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
  if (reduce) root.setAttribute("data-se-still", ""); // the bar appears with no slide
  const wait = options.wait || 5000;
  const bar = root.querySelector(".se-undo-pattern__bar");
  const message = root.querySelector(".se-undo-pattern__message");
  let pending = null, timer = 0;
  const commit = () => {
    if (!pending) return;
    const row = pending;
    pending = null;
    clearTimeout(timer);
    bar.hidden = true;
    root.dispatchEvent(new CustomEvent("se-undo-commit", { detail: { row } }));
  };
  const onClick = (e) => {
    const t = e.target.closest ? e.target : null;
    if (!t) return;
    const del = t.closest("[data-se-delete]");
    if (del && root.contains(del)) {
      commit(); // a second delete makes the first one final
      pending = del.closest(".se-undo-pattern__item");
      if (!pending) return;
      pending.hidden = true;
      if (message) message.textContent = "Deleted";
      bar.hidden = false;
      timer = setTimeout(commit, wait);
    } else if (t.closest("[data-se-undo]") && pending) {
      clearTimeout(timer);
      pending.hidden = false;
      pending = null;
      bar.hidden = true;
    }
  };
  bar.setAttribute("role", "status");
  bar.hidden = true;
  root.addEventListener("click", onClick);
  return () => {
    clearTimeout(timer);
    root.removeEventListener("click", onClick);
    if (pending) pending.hidden = false;
    root.removeAttribute("data-se-still");
  };
}
