/* Carousel behavior: arrows, dots and a "2 / 5" count for a CSS scroll-snap row. The row itself is focusable,
   so the arrow keys also scroll it. Under reduced motion the arrows jump instead of gliding. */
export function attach(root, options = {}) {
  const reduce = typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
  const track = root.querySelector(".se-carousel__track");
  const slides = [...root.querySelectorAll(".se-carousel__slide")];
  const dots = root.querySelector(".se-carousel__dots");
  const count = root.querySelector(".se-carousel__count");
  const prev = root.querySelector("[data-se-prev]");
  const next = root.querySelector("[data-se-next]");
  if (dots && !dots.children.length) slides.forEach(() => dots.appendChild(Object.assign(document.createElement("span"), { className: "se-carousel__dot" })));
  const current = () => {
    const x = track.scrollLeft;
    let best = 0;
    slides.forEach((s, i) => { if (Math.abs(s.offsetLeft - track.offsetLeft - x) < Math.abs(slides[best].offsetLeft - track.offsetLeft - x)) best = i; });
    return best;
  };
  const sync = () => {
    const i = current();
    if (count) count.textContent = (i + 1) + " / " + slides.length;
    if (dots) [...dots.children].forEach((d, n) => d.setAttribute("aria-current", String(n === i)));
    if (prev) prev.disabled = i === 0;
    if (next) next.disabled = i === slides.length - 1;
  };
  const go = (i) => {
    const s = slides[Math.max(0, Math.min(slides.length - 1, i))];
    if (s && track.scrollTo) track.scrollTo({ left: s.offsetLeft - track.offsetLeft, behavior: reduce ? "auto" : "smooth" });
  };
  const onPrev = () => go(current() - 1);
  const onNext = () => go(current() + 1);
  track.addEventListener("scroll", sync, { passive: true });
  if (prev) prev.addEventListener("click", onPrev);
  if (next) next.addEventListener("click", onNext);
  sync();
  return () => {
    track.removeEventListener("scroll", sync);
    if (prev) prev.removeEventListener("click", onPrev);
    if (next) next.removeEventListener("click", onNext);
  };
}
