/* Autocomplete behavior: shows matches under the field while the person types. Options: { items: ["Monday", ...] }.
   Up and Down choose, Enter or a click fills the field and sends "se-autocomplete-select"; Escape closes the list. */
export function attach(root, options = {}) {
  const reduce = typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
  if (reduce) root.setAttribute("data-se-still", ""); // nothing here animates
  const input = root.querySelector(".se-autocomplete__input");
  const list = root.querySelector(".se-autocomplete__list");
  const all = options.items || [];
  let at = -1;
  const opts = () => [...list.children];
  const mark = () => {
    opts().forEach((el, n) => el.setAttribute("aria-selected", String(n === at)));
    if (opts()[at]) input.setAttribute("aria-activedescendant", opts()[at].id);
    else input.removeAttribute("aria-activedescendant");
  };
  const hide = () => { list.hidden = true; input.setAttribute("aria-expanded", "false"); at = -1; mark(); };
  const choose = (text) => { input.value = text; hide(); root.dispatchEvent(new CustomEvent("se-autocomplete-select", { detail: { value: text } })); };
  const render = () => {
    const q = input.value.trim().toLowerCase();
    const found = q ? all.filter((t) => t.toLowerCase().includes(q)).slice(0, 6) : [];
    list.replaceChildren(...found.map((t, n) => {
      const li = document.createElement("li");
      li.className = "se-autocomplete__option";
      li.id = "se-autocomplete-opt-" + n;
      li.setAttribute("role", "option");
      const i = t.toLowerCase().indexOf(q);
      const mark = document.createElement("mark");
      mark.textContent = t.slice(i, i + q.length);
      li.append(t.slice(0, i), mark, t.slice(i + q.length));
      li.dataset.value = t;
      return li;
    }));
    list.hidden = !found.length;
    input.setAttribute("aria-expanded", String(found.length > 0));
    at = -1;
    mark();
  };
  const onKey = (e) => {
    const n = opts().length;
    if (e.key === "ArrowDown" && n) { e.preventDefault(); at = (at + 1) % n; mark(); }
    else if (e.key === "ArrowUp" && n) { e.preventDefault(); at = (at - 1 + n) % n; mark(); }
    else if (e.key === "Enter" && at >= 0) { e.preventDefault(); choose(opts()[at].dataset.value); }
    else if (e.key === "Escape" && !list.hidden) { e.stopPropagation(); hide(); }
  };
  const onDown = (e) => { const li = e.target.closest && e.target.closest(".se-autocomplete__option"); if (li) { e.preventDefault(); choose(li.dataset.value); } };
  input.setAttribute("role", "combobox");
  input.setAttribute("aria-autocomplete", "list");
  input.setAttribute("autocomplete", "off");
  input.setAttribute("aria-controls", list.id || (list.id = "se-autocomplete-list"));
  list.setAttribute("role", "listbox");
  hide();
  input.addEventListener("input", render);
  input.addEventListener("keydown", onKey);
  input.addEventListener("blur", hide);
  list.addEventListener("pointerdown", onDown);
  return () => {
    input.removeEventListener("input", render);
    input.removeEventListener("keydown", onKey);
    input.removeEventListener("blur", hide);
    list.removeEventListener("pointerdown", onDown);
    root.removeAttribute("data-se-still");
  };
}
