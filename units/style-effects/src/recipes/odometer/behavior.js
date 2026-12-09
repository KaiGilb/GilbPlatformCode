// Odometer Digits: each digit of [data-odometer] becomes a strip of 0 to 9 that rolls to the right number when the attribute changes.
// Screen readers get the whole number. Under reduced motion the text is simply replaced, with no roll.
const reduced = () => typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
const ATTR = "data-odometer";

/**
 * @param {Element} root a block that holds one or more elements with data-odometer (or is one)
 * @returns {() => void} detach
 */
export function attach(root) {
  const find = () => [...root.querySelectorAll(`[${ATTR}]`), ...(root.matches(`[${ATTR}]`) ? [root] : [])];
  const originals = new Map();
  const setDigits = (el) => el.querySelectorAll(".se-odometer__strip").forEach((s) => s.style.setProperty("--se-odometer-d", s.dataset.d));
  const render = (el) => {
    const value = el.getAttribute(ATTR) ?? "";
    if (!originals.has(el)) originals.set(el, el.textContent || "");
    if (reduced()) {
      el.textContent = value;
      return;
    }
    const strips = [...el.querySelectorAll(".se-odometer__strip")];
    const digits = [...value].filter((c) => /\d/.test(c));
    if (strips.length === digits.length && strips.length > 0 && el.querySelector(".se-odometer__sr")?.textContent.replace(/\d/g, "") === value.replace(/\d/g, "")) {
      strips.forEach((s, i) => (s.dataset.d = digits[i]));
      el.querySelector(".se-odometer__sr").textContent = value;
      setDigits(el);
      return;
    }
    const sr = document.createElement("span");
    sr.className = "se-odometer__sr";
    sr.textContent = value;
    const parts = [...value].map((c) => {
      const cell = document.createElement("span");
      cell.setAttribute("aria-hidden", "true");
      if (!/\d/.test(c)) {
        cell.textContent = c;
        return cell;
      }
      cell.className = "se-odometer__digit";
      const strip = document.createElement("span");
      strip.className = "se-odometer__strip";
      strip.dataset.d = c;
      for (let n = 0; n < 10; n++) {
        const d = document.createElement("span");
        d.textContent = String(n);
        strip.append(d);
      }
      strip.style.setProperty("--se-odometer-d", "0");
      cell.append(strip);
      return cell;
    });
    el.replaceChildren(sr, ...parts);
    void el.offsetWidth;
    setDigits(el);
  };
  const watcher = new MutationObserver((records) => {
    for (const r of records) if (r.target instanceof Element) render(r.target);
  });
  if (!reduced()) find().forEach(render);
  watcher.observe(root, { attributes: true, attributeFilter: [ATTR], subtree: true });
  return () => {
    watcher.disconnect();
    for (const [el, text] of originals) el.textContent = text;
    originals.clear();
  };
}
