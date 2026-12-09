/* Tabs behavior: sets the tab roles and wires the keys. Arrow Left/Right move between tabs, Home and End jump,
   only the selected tab is in the Tab order (roving tabindex). Nothing here animates. */
export function attach(root, options = {}) {
  const reduce = typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
  if (reduce) root.setAttribute("data-se-still", ""); // the panels already switch without motion
  const list = root.querySelector('[role="tablist"]');
  const tabs = [...root.querySelectorAll('[role="tab"]')];
  const panelOf = (tab) => root.querySelector('[id="' + (tab.getAttribute("aria-controls") || "-") + '"]');
  const select = (tab, focus) => {
    for (const t of tabs) {
      const on = t === tab;
      t.setAttribute("aria-selected", String(on));
      t.tabIndex = on ? 0 : -1;
      const p = panelOf(t);
      if (p) p.hidden = !on;
    }
    if (focus) tab.focus();
  };
  const onClick = (e) => {
    const tab = e.target.closest && e.target.closest('[role="tab"]');
    if (tab && tabs.includes(tab)) select(tab, false);
  };
  const onKey = (e) => {
    const at = tabs.indexOf(document.activeElement);
    if (at < 0) return;
    const to = { ArrowRight: (at + 1) % tabs.length, ArrowLeft: (at - 1 + tabs.length) % tabs.length, Home: 0, End: tabs.length - 1 }[e.key];
    if (to === undefined) return;
    e.preventDefault();
    select(tabs[to], true);
  };
  list.addEventListener("click", onClick);
  list.addEventListener("keydown", onKey);
  select(tabs.find((t) => t.getAttribute("aria-selected") === "true") || tabs[0], false);
  return () => {
    list.removeEventListener("click", onClick);
    list.removeEventListener("keydown", onKey);
    root.removeAttribute("data-se-still");
  };
}
