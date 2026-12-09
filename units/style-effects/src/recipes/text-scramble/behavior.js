// Text Scramble: random letters settle into the real text, left to right. Screen readers get the real text at once.
// Under reduced motion it does nothing, so the real text stays as it is.
const reduced = () => typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
const NOISE = "!<>-_/[]{}=+*^?#abcdefghijklmnopqrstuvwxyz";

export function attach(root, options = {}) {
  const full = root.textContent || "";
  if (reduced() || !full) return () => {};
  const saved = [...root.childNodes];
  const sr = document.createElement("span");
  sr.className = "se-text-scramble__sr";
  sr.textContent = full;
  const text = document.createElement("span");
  text.className = "se-text-scramble__text";
  text.setAttribute("aria-hidden", "true");
  root.replaceChildren(sr, text);
  const letters = [...full];
  const settle = Number(options.settle) || 12;
  let frame = 0;
  const draw = () => {
    const parts = letters.map((ch, i) => {
      if (ch === " " || frame >= i * 2 + settle) return document.createTextNode(ch);
      const s = document.createElement("span");
      s.className = "se-text-scramble__noise";
      s.textContent = NOISE[Math.floor(Math.random() * NOISE.length)];
      return s;
    });
    text.replaceChildren(...parts);
  };
  const timer = setInterval(() => {
    frame += 1;
    draw();
    if (frame >= (letters.length - 1) * 2 + settle) clearInterval(timer);
  }, 40);
  draw();
  return () => {
    clearInterval(timer);
    root.replaceChildren(...saved);
  };
}
