/* Debounce behavior: waits until typing stops, then sends "se-debounce" with the value. The wait is the CSS custom
   property --se-debounce-wait (default 300ms), or options.wait in ms. While waiting the root has data-waiting.
   Reduced motion: the timing is the same (it is not an animation); the bar just stops moving. */
export function attach(root, options = {}) {
  const reduce = typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
  const input = root.querySelector(".se-debounce__input");
  const status = root.querySelector(".se-debounce__status");
  let timer = 0;
  const wait = () => {
    const raw = options.wait || (typeof getComputedStyle === "function" ? getComputedStyle(root).getPropertyValue("--se-debounce-wait") : "");
    const n = parseFloat(raw);
    return n > 0 ? (String(raw).trim().endsWith("ms") || options.wait ? n : n * 1000) : 300;
  };
  const settle = () => {
    timer = 0;
    root.removeAttribute("data-waiting");
    if (status) status.textContent = 'Searched for "' + input.value + '"';
    root.dispatchEvent(new CustomEvent("se-debounce", { detail: { value: input.value } }));
  };
  const onInput = () => {
    clearTimeout(timer);
    root.removeAttribute("data-waiting");
    if (!reduce) void root.offsetWidth; // restart the bar on every key
    root.setAttribute("data-waiting", "");
    if (status) status.textContent = "Waiting for you to stop typing";
    timer = setTimeout(settle, wait());
  };
  input.addEventListener("input", onInput);
  return () => {
    clearTimeout(timer);
    input.removeEventListener("input", onInput);
    root.removeAttribute("data-waiting");
  };
}
