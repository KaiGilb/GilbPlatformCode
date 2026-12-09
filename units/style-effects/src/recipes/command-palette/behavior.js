/* Command Palette behavior: Ctrl or Cmd + K opens it (also any [data-se-open] button); typing filters the options;
   Up and Down choose, Enter runs (clicks) the chosen option, Escape closes and returns focus. */
export function attach(root, options = {}) {
  const reduce = typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
  if (reduce) root.setAttribute("data-se-still", ""); // the panel appears with no fade
  const input = root.querySelector(".se-command-palette__input");
  const list = root.querySelector(".se-command-palette__list");
  const items = () => [...root.querySelectorAll(".se-command-palette__item")];
  const shown = () => items().filter((el) => !el.hidden);
  let back = null;
  let at = 0;
  const mark = () => {
    const s = shown();
    at = Math.max(0, Math.min(at, s.length - 1));
    items().forEach((el) => el.setAttribute("aria-selected", "false"));
    if (s[at]) { s[at].setAttribute("aria-selected", "true"); input.setAttribute("aria-activedescendant", s[at].id); }
    else input.removeAttribute("aria-activedescendant");
  };
  const filter = () => {
    const q = input.value.trim().toLowerCase();
    items().forEach((el) => { el.hidden = q !== "" && !el.textContent.toLowerCase().includes(q); });
    at = 0;
    mark();
  };
  const open = (from) => {
    back = from || document.activeElement;
    root.setAttribute("data-open", "");
    input.setAttribute("aria-expanded", "true");
    input.value = "";
    filter();
    input.focus({ preventScroll: true });
  };
  const close = () => {
    if (!root.hasAttribute("data-open")) return;
    root.removeAttribute("data-open");
    input.setAttribute("aria-expanded", "false");
    if (back && back.focus) back.focus({ preventScroll: true });
    back = null;
  };
  const onDoc = (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") { e.preventDefault(); root.hasAttribute("data-open") ? close() : open(); }
  };
  const onKey = (e) => {
    if (!root.hasAttribute("data-open")) return;
    if (e.key === "Escape") { e.stopPropagation(); close(); }
    else if (e.key === "ArrowDown") { e.preventDefault(); at += 1; mark(); }
    else if (e.key === "ArrowUp") { e.preventDefault(); at -= 1; mark(); }
    else if (e.key === "Enter") { const el = shown()[at]; if (el) { e.preventDefault(); close(); el.click(); } }
    else if (e.key === "Tab") e.preventDefault(); // one field only: keep focus in it
  };
  const onClick = (e) => {
    const t = e.target;
    if (!t || !t.closest) return;
    const opener = t.closest("[data-se-open]");
    if (opener && root.contains(opener)) return open(opener);
    if (t.classList.contains("se-command-palette__scrim")) close();
    const it = t.closest(".se-command-palette__item");
    if (it && list.contains(it) && root.hasAttribute("data-open")) close();
  };
  input.setAttribute("role", "combobox");
  input.setAttribute("aria-controls", list.id || (list.id = "se-command-palette-list"));
  list.setAttribute("role", "listbox");
  items().forEach((el, n) => { el.setAttribute("role", "option"); if (!el.id) el.id = "se-command-palette-item-" + n; });
  const scope = options.scope || document; // options.global === false: no Ctrl+K, only the [data-se-open] buttons
  if (options.global !== false) scope.addEventListener("keydown", onDoc);
  root.addEventListener("keydown", onKey);
  root.addEventListener("click", onClick);
  input.addEventListener("input", filter);
  mark();
  return () => {
    scope.removeEventListener("keydown", onDoc);
    root.removeEventListener("keydown", onKey);
    root.removeEventListener("click", onClick);
    input.removeEventListener("input", filter);
    root.removeAttribute("data-se-still");
    root.removeAttribute("data-open");
  };
}
