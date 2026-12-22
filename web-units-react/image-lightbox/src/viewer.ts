/**
 * The full-screen viewer, fetched by ./enhance when a picture is about to be opened. It is a native
 * <dialog> shown modal, so the page behind is inert and the browser's own close requests close it: Escape,
 * and the back gesture where the browser sends it to a dialog (it has CloseWatcher). Where it does not, one
 * history entry is added while open, so that Back closes the picture and does not leave the page.
 *
 * The picture grows from its own place on the page and shrinks back to it, by transform and opacity.
 * The file already on the page is shown at once; the largest one takes its place when it is decoded.
 */
import { isOurLink, opens } from "./enhance";
import { MAX_ZOOM, TAP_ZOOM, ZOOM_STEP, clamp, largestOf, panLimit, readSwipe, rubber, zoomAround } from "./gestures";
import { CSS } from "./styles";

export const WORDS = {
  dialog: "Picture",
  close: "Close",
  previous: "Previous picture",
  next: "Next picture",
  zoomIn: "Zoom in",
  zoomOut: "Zoom out",
  zoomReset: "Fit to screen",
  count: "{n} of {total}",
  loading: "Loading picture",
  loadFailed: "Picture could not be loaded",
};

const OPEN_MS = 240;
const SPRING_MS = 200;
const IDLE_MS = 2500;
const GAP = 24;

interface Rect { x: number; y: number; w: number; h: number }
interface Pose { r: Rect; i: Rect; rad: number }
interface Item { el: HTMLElement; img: HTMLImageElement; alt: string; caption: string; large: string; w: number; h: number; guessed: boolean }
interface Slide {
  n: number;
  el: HTMLElement;
  frame: HTMLElement;
  img: HTMLImageElement;
  w: number;
  h: number;
  box: Rect;
  z: number;
  tx: number;
  ty: number;
  asked: boolean;
}

function itemOf(el: HTMLElement, root: HTMLElement): Item {
  const link = el.tagName === "A";
  const img = (link ? el.querySelector("img")! : el) as HTMLImageElement;
  const alt = img.alt.trim();
  const best = largestOf(img);
  const explicit = el.dataset.full || img.dataset.full;
  const figure = img.closest("figure")?.querySelector("figcaption")?.textContent?.trim();
  const given = figure || el.dataset.caption || img.dataset.caption || el.title || img.title;
  const none = root.dataset.noCaption !== undefined || el.dataset.noCaption !== undefined;
  const asAlt = root.dataset.altCaption !== undefined || el.dataset.altCaption !== undefined;
  const attrW = Number(img.getAttribute("width")) || 0;
  const attrH = Number(img.getAttribute("height")) || 0;
  const ratio = img.naturalWidth && img.naturalHeight ? img.naturalWidth / img.naturalHeight
    : attrW && attrH ? attrW / attrH : (img.offsetWidth || 3) / (img.offsetHeight || 2);
  // The real pixels we know of: the widest candidate, the width attribute or what is loaded.
  // A large file named by hand has no known size: take it to be large, and settle when it has loaded.
  const w = Math.max(explicit ? 2400 : best?.width ?? 0, attrW, img.naturalWidth) || 1600;
  return {
    el, img, alt,
    caption: none ? "" : given || (asAlt ? alt : ""),
    large: explicit || best?.url || (link ? (el as HTMLAnchorElement).href : "") || img.currentSrc || img.src,
    w, h: w / ratio, guessed: !!explicit,
  };
}

/** Every picture that belongs with `el`: the article's, the named group's, or itself. */
function itemsFor(el: HTMLElement, root: HTMLElement): Item[] {
  let els: Element[] = [el];
  if (!isOurLink(root)) {
    els = [...root.querySelectorAll("a, img")].filter((e) => (e.tagName === "A" ? isOurLink(e) && e.querySelector("img") : opens(e as HTMLImageElement)));
  } else if (root.dataset.lightboxGroup) {
    els = [...document.querySelectorAll("a[data-lightbox-group]")].filter((e) => isOurLink(e) && (e as HTMLElement).dataset.lightboxGroup === root.dataset.lightboxGroup);
  }
  return (els as HTMLElement[]).map((e) => itemOf(e, root));
}

/** Where the picture is on the page: the part of it that shows, where the whole file would be, and the rounding. */
function placeOf(img: HTMLImageElement): Pose | null {
  const b = img.getBoundingClientRect();
  if (!b.width || !b.height) return null;
  const s = getComputedStyle(img);
  const px = (v: string) => parseFloat(v) || 0;
  const l = px(s.borderLeftWidth) + px(s.paddingLeft);
  const t = px(s.borderTopWidth) + px(s.paddingTop);
  const box = { x: b.left + l, y: b.top + t, w: b.width - l - px(s.borderRightWidth) - px(s.paddingRight), h: b.height - t - px(s.borderBottomWidth) - px(s.paddingBottom) };
  const nw = img.naturalWidth || box.w;
  const nh = img.naturalHeight || box.h;
  const fit = s.objectFit;
  const contain = Math.min(box.w / nw, box.h / nh);
  const k = fit === "cover" ? Math.max(box.w / nw, box.h / nh) : fit === "contain" ? contain : fit === "none" ? 1 : fit === "scale-down" ? Math.min(1, contain) : 0;
  const w = k ? nw * k : box.w;
  const h = k ? nh * k : box.h;
  const [ox = "50%", oy = "50%"] = (s.objectPosition || "").split(" ").filter(Boolean);
  const off = (v: string, free: number) => (v.endsWith("%") ? (free * parseFloat(v)) / 100 : px(v));
  const i = { x: box.x + off(ox, box.w - w), y: box.y + off(oy, box.h - h), w, h };
  let x0 = Math.max(box.x, i.x);
  let y0 = Math.max(box.y, i.y);
  let x1 = Math.min(box.x + box.w, i.x + i.w);
  let y1 = Math.min(box.y + box.h, i.y + i.h);
  let rad = px(s.borderTopLeftRadius);
  // A wrapper that cuts and rounds the picture counts too.
  for (let p = img.parentElement, n = 0; p && n < 3; p = p.parentElement, n++) {
    const ps = getComputedStyle(p);
    if (ps.display === "contents" || !/hidden|clip/.test(ps.overflow + ps.overflowX)) continue;
    const r = p.getBoundingClientRect();
    x0 = Math.max(x0, r.left);
    y0 = Math.max(y0, r.top);
    x1 = Math.min(x1, r.right);
    y1 = Math.min(y1, r.bottom);
    rad = rad || px(ps.borderTopLeftRadius);
  }
  return x1 > x0 && y1 > y0 ? { r: { x: x0, y: y0, w: x1 - x0, h: y1 - y0 }, i, rad } : null;
}

const mix = (a: Rect, b: Rect, e: number): Rect => ({ x: a.x + (b.x - a.x) * e, y: a.y + (b.y - a.y) * e, w: a.w + (b.w - a.w) * e, h: a.h + (b.h - a.h) * e });

/** Keyframes that take a frame laid out at `base` from one pose to another: the frame cuts, the picture inside is unstretched. */
export function flight(base: Rect, from: Pose, to: Pose, steps = 20) {
  const frame: Keyframe[] = [];
  const img: Keyframe[] = [];
  const rounded = from.rad > 0 || to.rad > 0;
  for (let n = 0; n <= steps; n++) {
    const e = 1 - (1 - n / steps) ** 3;
    const r = mix(from.r, to.r, e);
    const i = mix(from.i, to.i, e);
    const sx = r.w / base.w;
    const sy = r.h / base.h;
    const rad = from.rad + (to.rad - from.rad) * e;
    frame.push({ transform: `translate(${r.x - base.x}px,${r.y - base.y}px) scale(${sx},${sy})`, ...(rounded ? { borderRadius: `${rad / sx}px / ${rad / sy}px` } : {}) });
    img.push({ transform: `translate(${(i.x - r.x) / sx}px,${(i.y - r.y) / sy}px) scale(${i.w / r.w},${i.h / r.h})` });
  }
  return [frame, img] as const;
}

const still = () => !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
const animate = (el: Element, frames: Keyframe[], duration: number, easing = "linear"): Promise<unknown> => {
  if (!el.animate || !duration) return Promise.resolve();
  const a = el.animate(frames, { duration, easing });
  return a.finished.catch(() => {});
};
const stop = (el: Element) => el.getAnimations?.().forEach((a) => a.cancel());
/** Sets a transform, gliding to it from where the element is now. */
const put = (el: HTMLElement, transform: string, glide: boolean) => {
  if (glide && !still() && el.animate) {
    const from = getComputedStyle(el).transform;
    stop(el);
    el.animate([{ transform: from }, { transform }], { duration: SPRING_MS, easing: "cubic-bezier(.2,.7,.2,1)" });
  }
  el.style.transform = transform;
};

const icon = (d: string) => `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${d}"/></svg>`;

const make = <K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, parent?: Element): HTMLElementTagNameMap[K] => {
  const el = document.createElement(tag);
  el.className = cls;
  parent?.appendChild(el);
  return el;
};

let styled = 0;
function addStyle() {
  if (styled++) return;
  // A constructed sheet where the browser has it: a page's content policy that forbids <style> allows it.
  if (document.adoptedStyleSheets && typeof CSSStyleSheet.prototype.replaceSync === "function") {
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(CSS);
    document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
  } else {
    make("style", "", document.head).textContent = CSS;
  }
}

let current: { root: HTMLElement; destroy: () => void; back: (atOnce?: boolean) => void } | undefined;

// ----- Back, where the browser does not send it to a dialog ----------------------------------------------
/** Our history entry is there, and is ours to take away. */
let ours = false;
/** We asked to go back, and the popstate of that has not come. */
let leaving = false;
/** The page's own scroll restoration, and the wait to put it back. */
let restore: ScrollRestoration = "auto";
let later: ReturnType<typeof setTimeout> | undefined;
const scrolls = (mode: ScrollRestoration) => (history.scrollRestoration = mode);

function enter() {
  // While leaving, the entry is added when that has ended.
  if ("CloseWatcher" in window || leaving || ours) return;
  if (later) {
    clearTimeout(later);
    later = undefined;
    scrolls(restore);
  }
  // Already on our entry: the page was reloaded while open, or the visitor went forward to it.
  const there = history.state?.gwBox;
  restore = there ? "auto" : history.scrollRestoration;
  // Set before the entry is added, so that going back to the page's own entry moves nothing.
  scrolls("manual");
  if (!there) history.pushState({ ...history.state, gwBox: 1 }, "");
  ours = true;
  window.addEventListener("popstate", popped);
  window.addEventListener("pagehide", hid);
  window.addEventListener("pageshow", shown);
}
function release() {
  ours = false;
  // After the traversal has ended.
  later = setTimeout(() => {
    later = undefined;
    scrolls(restore);
  });
}
function leave() {
  if (!ours) return;
  if (!history.state?.gwBox) return release();
  ours = false;
  leaving = true;
  history.back();
}
function popped(e: PopStateEvent) {
  if (leaving) {
    leaving = false;
    release();
    // Opened again in the meantime.
    if (current) enter();
  } else if (ours && !history.state?.gwBox) {
    release();
    // Where the browser has drawn its own move already, a second one would look wrong.
    current?.back(e.hasUAVisualTransition);
  }
}
// A reload, or a return to the page, scrolls as the page had it.
const hid = () => ours && scrolls(restore);
const shown = () => ours && scrolls("manual");

/** Closes the viewer at once if it was opened from `root` (or from anywhere, without a root). */
export function close(root?: HTMLElement): void {
  if (current && (!root || current.root === root)) current.destroy();
}

/** Opens `el` (one of our links, or a picture) out of the part `root`. */
export function open(el: HTMLElement, root: HTMLElement, byKey = false): void {
  close();
  addStyle();
  const items = itemsFor(el, root);
  let at = Math.max(0, items.findIndex((it) => it.el === el));
  if (!items.length) return;
  let words = WORDS;
  try {
    words = { ...WORDS, ...JSON.parse(root.dataset.words ?? "{}") };
  } catch {
    // Unreadable words: the English ones.
  }
  const maxZoom = Number(root.dataset.maxZoom) || MAX_ZOOM;
  const many = items.length > 1;
  const count = (n: number) => words.count.replace("{n}", String(n + 1)).replace("{total}", String(items.length));

  const d = make("dialog", "gw-box-d");
  d.tabIndex = -1;
  const bg = make("div", "gw-box-bg", d);
  const stage = make("div", "gw-box-stage", d);
  const note = make("p", "gw-box-note", d);
  note.setAttribute("role", "status");
  const button = (cls: string, name: string, picture: string, parent: Element, act: () => void) => {
    const b = make("button", `gw-box-btn gw-box-${cls}`, parent);
    b.type = "button";
    b.setAttribute("aria-label", name);
    b.innerHTML = icon(picture);
    b.addEventListener("click", (e) => {
      act();
      // Focus stays in the dialog. After a mouse or finger press it leaves the button, so the controls may fade again.
      if (b.disabled || e.detail) d.focus();
    });
    return b;
  };
  const shut = button("close gw-box-ui", words.close, "M6 6l12 12M18 6L6 18", d, () => dismiss());
  const prev = many ? button("prev gw-box-ui", words.previous, "M15 5l-7 7 7 7", d, () => go(-1)) : null;
  const next = many ? button("next gw-box-ui", words.next, "M9 5l7 7-7 7", d, () => go(1)) : null;
  const counter = make("p", "gw-box-count gw-box-ui", d);
  counter.setAttribute("aria-hidden", "true");
  const foot = make("div", "gw-box-foot gw-box-ui", d);
  const cap = make("p", "gw-box-cap", foot);
  const tools = make("div", "gw-box-tools", foot);
  const zoomOut = button("out", words.zoomOut, "M5 12h14", tools, () => zoomBy(1 / ZOOM_STEP));
  const fit = button("fit", words.zoomReset, "M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5", tools, () => view(current_(), 1, 0, 0, true));
  const zoomIn = button("in", words.zoomIn, "M12 5v14M5 12h14", tools, () => zoomBy(ZOOM_STEP));
  const live = make("p", "gw-box-sr", d);
  live.setAttribute("aria-live", "polite");
  live.setAttribute("aria-atomic", "true");

  const slides = new Map<number, Slide>();
  const current_ = () => slides.get(at)!;
  let screen = { w: 0, h: 0 };
  let reserve = 0;
  let closing = false;
  let settled = false;
  let opening: Promise<unknown> = Promise.resolve();
  let idle: ReturnType<typeof setTimeout> | undefined;
  let slow: ReturnType<typeof setTimeout> | undefined;
  let hidden: HTMLImageElement | null = null;
  const html = document.documentElement;
  const saved = { overflow: html.style.overflow, gutter: html.style.scrollbarGutter };

  const hide = (img: HTMLImageElement | null) => {
    if (hidden) hidden.style.visibility = hidden.dataset.gwWas ?? "";
    if (hidden) delete hidden.dataset.gwWas;
    hidden = img;
    if (img) {
      img.dataset.gwWas = img.style.visibility;
      img.style.visibility = "hidden";
    }
  };

  // ----- layout -------------------------------------------------------------------------------------------
  const boxFor = (w: number, h: number): Rect => {
    const margin = screen.w < 700 ? 0 : 24;
    const room = { w: screen.w - margin * 2, h: screen.h - (reserve ? reserve : margin) - margin };
    // Never past the picture's real pixels at first.
    const k = Math.min(1, room.w / w, room.h / h);
    return { x: (screen.w - w * k) / 2, y: margin + (room.h - h * k) / 2, w: w * k, h: h * k };
  };
  const place = (s: Slide) => {
    s.box = boxFor(s.w, s.h);
    const st = s.frame.style;
    st.left = `${s.box.x}px`;
    st.top = `${s.box.y}px`;
    st.width = `${s.box.w}px`;
    st.height = `${s.box.h}px`;
  };
  /** The most a picture can be enlarged: at least enough for a tall one to fill the width and a wide one the height. */
  const most = (s: Slide) => Math.max(maxZoom, screen.w / s.box.w, screen.h / s.box.h);
  const apply = (s: Slide, glide: boolean) => {
    put(s.frame, s.z === 1 && !s.tx && !s.ty ? "" : `translate(${s.tx + (s.box.w * (1 - s.z)) / 2}px,${s.ty + (s.box.h * (1 - s.z)) / 2}px) scale(${s.z})`, glide);
  };
  const unzoom = (s: Slide, glide: boolean) => {
    s.z = 1;
    s.tx = s.ty = 0;
    apply(s, glide);
  };
  const controls = () => {
    const s = current_();
    d.classList.toggle("gw-box-zoomed", s.z > 1.001);
    zoomOut.disabled = fit.disabled = s.z <= 1.001;
    zoomIn.disabled = s.z >= most(s) - 0.001;
    if (prev) prev.disabled = at === 0;
    if (next) next.disabled = at === items.length - 1;
    const f = document.activeElement as HTMLButtonElement | null;
    if (f?.disabled) d.focus();
  };
  /** Zoom and pan, held inside the edges. */
  const view = (s: Slide, z: number, tx: number, ty: number, glide: boolean) => {
    s.z = clamp(z, 1, most(s));
    const lim = panLimit(s.z, s.box.w, s.box.h, screen.w, screen.h);
    s.tx = clamp(tx, -lim.x, lim.x);
    s.ty = clamp(ty, -lim.y, lim.y);
    apply(s, glide);
    controls();
  };
  /** The point (px, py) of the screen as an offset from the picture's laid-out centre. */
  const fromCentre = (s: Slide, px: number, py: number) => [px - (s.box.x + s.box.w / 2), py - (s.box.y + s.box.h / 2)] as const;
  const zoomAt = (z: number, px: number, py: number, glide: boolean) => {
    const s = current_();
    const next = zoomAround(s.z, s.tx, s.ty, clamp(z, 1, most(s)), ...fromCentre(s, px, py));
    view(s, next.scale, next.tx, next.ty, glide);
  };
  const zoomBy = (k: number) => {
    const s = current_();
    zoomAt(s.z * k, s.box.x + s.box.w / 2 + s.tx, s.box.y + s.box.h / 2 + s.ty, true);
  };
  const track = (drag: number, glide: boolean) => {
    for (const s of slides.values()) put(s.el, `translateX(${(s.n - at) * (screen.w + GAP) + drag}px)`, glide);
  };

  // ----- loading ------------------------------------------------------------------------------------------
  const load = async (s: Slide) => {
    const it = items[s.n]!;
    if (s.asked) return;
    s.asked = true;
    const big = new Image();
    big.src = it.large;
    let ok = true;
    try {
      await (big.decode ? big.decode() : new Promise((yes, no) => { big.onload = yes; big.onerror = no; }));
    } catch {
      ok = false;
    }
    if (s.n === at) {
      clearTimeout(slow);
      note.textContent = "";
    }
    // Not before the opening move has ended: it is running on the old one.
    await opening;
    if (closing || slides.get(s.n) !== s) return;
    if (ok) {
      big.className = "gw-box-img";
      big.alt = it.alt;
      big.draggable = false;
      const old = s.img;
      s.frame.appendChild(big);
      s.img = big;
      // The old one stays under it for two frames, so nothing flashes.
      requestAnimationFrame(() => requestAnimationFrame(() => old.remove()));
      if (big.naturalWidth) {
        const before = s.box;
        s.w = big.naturalWidth;
        s.h = big.naturalHeight || s.h;
        place(s);
        if (Math.abs(before.w - s.box.w) > 1 || Math.abs(before.h - s.box.h) > 1) {
          unzoom(s, false);
          if (!still()) animate(s.frame, [{ transform: `translate(${before.x - s.box.x}px,${before.y - s.box.y}px) scale(${before.w / s.box.w},${before.h / s.box.h})` }, { transform: "none" }], SPRING_MS, "ease-out");
          if (s.n === at) controls();
        }
      }
    } else if (s.img.complete && s.img.naturalWidth) {
      // The page's own file stays; if its size was a guess, it goes back to its own.
      if (it.guessed) {
        const w = Math.max(Number(it.img.getAttribute("width")) || 0, it.img.naturalWidth);
        s.h *= w / s.w;
        s.w = w;
        place(s);
      }
    } else {
      // Nothing is showing: the page's own file, else say so.
      const failed = () => { if (s.n === at) note.textContent = words.loadFailed; };
      const own = it.img.currentSrc || it.img.src;
      if (own && own !== s.img.src) {
        s.img.onerror = failed;
        s.img.src = own;
      } else {
        failed();
      }
    }
  };
  const around = async () => {
    const s = current_();
    clearTimeout(slow);
    note.textContent = "";
    if (!s.asked) slow = setTimeout(() => { if (!closing && current_() === s) note.textContent = words.loading; }, 500);
    await load(s);
    if (!closing) for (const n of [at + 1, at - 1]) if (slides.has(n)) load(slides.get(n)!);
  };

  const build = () => {
    for (const [n, s] of slides) {
      if (Math.abs(n - at) > 1) {
        s.el.remove();
        slides.delete(n);
      }
    }
    for (const n of [at - 1, at, at + 1]) {
      const it = items[n];
      if (!it || slides.has(n)) continue;
      const elSlide = make("div", "gw-box-slide", stage);
      const frame = make("div", "gw-box-frame", elSlide);
      const img = make("img", "gw-box-img", frame);
      img.alt = it.alt;
      img.draggable = false;
      img.decoding = "sync";
      // The file already on the page shows at once.
      img.src = it.img.currentSrc || it.large;
      const s: Slide = { n, el: elSlide, frame, img, w: it.w, h: it.h, box: { x: 0, y: 0, w: 0, h: 0 }, z: 1, tx: 0, ty: 0, asked: false };
      place(s);
      elSlide.style.transform = `translateX(${(n - at) * (screen.w + GAP)}px)`;
      slides.set(n, s);
    }
    for (const [n, s] of slides) {
      s.el.toggleAttribute("inert", n !== at);
      s.el.setAttribute("aria-hidden", String(n !== at));
    }
  };

  const show = (announce: boolean) => {
    const it = items[at]!;
    cap.textContent = it.caption;
    counter.textContent = many ? count(at) : "";
    d.setAttribute("aria-label", it.alt || words.dialog);
    if (announce) live.textContent = `${count(at)}, ${it.alt}`;
    controls();
    around();
  };

  function go(dir: number) {
    const to = clamp(at + dir, 0, items.length - 1);
    if (to === at) {
      track(0, true);
      return;
    }
    const was = current_();
    unzoom(was, true);
    at = to;
    build();
    track(0, true);
    hide(items[at]!.img);
    show(true);
  }

  // ----- closing ------------------------------------------------------------------------------------------
  function destroy() {
    if (settled) return;
    settled = closing = true;
    clearTimeout(idle);
    clearTimeout(slow);
    window.removeEventListener("resize", resize);
    d.removeEventListener("close", destroy);
    if (d.open) d.close();
    d.remove();
    const it = items[at]!;
    hide(null);
    html.style.overflow = saved.overflow;
    html.style.scrollbarGutter = saved.gutter;
    current = undefined;
    leave();
    // The picture last looked at gets the focus, else the one that was opened.
    const back = it.el.isConnected ? it.el : el;
    if (back.isConnected) back.focus({ preventScroll: true });
  }

  async function dismiss(atOnce?: boolean) {
    if (closing) return;
    closing = true;
    const s = current_();
    const it = items[at]!;
    const fr = s.frame.getBoundingClientRect();
    const alpha = Number(getComputedStyle(bg).opacity || 1);
    const shown = it.img.getBoundingClientRect();
    if (it.img.isConnected && (shown.top < 0 || shown.bottom > window.innerHeight)) {
      it.img.scrollIntoView?.({ block: shown.height > window.innerHeight ? "nearest" : "center", inline: "nearest", behavior: "instant" });
    }
    if (atOnce) return destroy();
    const to = it.img.isConnected ? placeOf(it.img) : null;
    const onScreen = to && to.r.y < window.innerHeight && to.r.y + to.r.h > 0;
    d.classList.add("gw-box-idle");
    const jobs = [animate(bg, [{ opacity: alpha }, { opacity: 0 }], still() ? 100 : OPEN_MS)];
    bg.style.opacity = "0";
    for (const other of slides.values()) if (other !== s) other.el.style.visibility = "hidden";
    if (onScreen && !still() && fr.width) {
      const from = { x: fr.left, y: fr.top, w: fr.width, h: fr.height };
      stop(s.el);
      stop(s.frame);
      s.el.style.transform = "";
      s.frame.style.transform = "";
      const [frame, img] = flight(s.box, { r: from, i: from, rad: 0 }, to);
      // The last pose is kept until the dialog is gone.
      s.frame.style.transform = String(frame.at(-1)!.transform);
      s.frame.style.borderRadius = String(frame.at(-1)!.borderRadius ?? "");
      s.img.style.transform = String(img.at(-1)!.transform);
      jobs.push(animate(s.frame, frame, OPEN_MS), animate(s.img, img, OPEN_MS));
    } else {
      jobs.push(animate(stage, [{ opacity: 1 }, { opacity: 0 }], 120));
      stage.style.opacity = "0";
    }
    await Promise.all(jobs);
    destroy();
  }

  // ----- controls that rest -------------------------------------------------------------------------------
  const wake = () => {
    clearTimeout(idle);
    d.classList.remove("gw-box-idle");
    idle = setTimeout(() => {
      // Never hidden while a control, or the caption, has the focus.
      if (document.activeElement === d || !d.contains(document.activeElement)) d.classList.add("gw-box-idle");
    }, IDLE_MS);
  };

  // ----- keys ---------------------------------------------------------------------------------------------
  d.addEventListener("keydown", (e) => {
    wake();
    if (e.ctrlKey || e.metaKey || e.altKey || closing) return;
    const s = current_();
    const zoomed = s.z > 1.001;
    const key = e.key;
    if (key === "Tab") {
      // Moved by hand, so it stays inside in every browser.
      const list = [...d.querySelectorAll<HTMLElement>("button:not([disabled])")];
      const i = list.indexOf(document.activeElement as HTMLElement);
      list[i < 0 ? (e.shiftKey ? list.length - 1 : 0) : (i + (e.shiftKey ? -1 : 1) + list.length) % list.length]?.focus();
    } else if (key === "Escape") {
      dismiss();
    } else if (key === "ArrowLeft" || key === "ArrowRight") {
      const dir = key === "ArrowLeft" ? -1 : 1;
      if (zoomed) view(s, s.z, s.tx - dir * 60, s.ty, true);
      else go(dir);
    } else if ((key === "ArrowUp" || key === "ArrowDown") && zoomed) {
      view(s, s.z, s.tx, s.ty + (key === "ArrowUp" ? 60 : -60), true);
    } else if (key === "Home" || key === "End") {
      go((key === "Home" ? 0 : items.length - 1) - at);
    } else if (key === "+" || key === "=") {
      zoomBy(ZOOM_STEP);
    } else if (key === "-" || key === "_") {
      zoomBy(1 / ZOOM_STEP);
    } else if (key === "0") {
      view(s, 1, 0, 0, true);
    } else {
      return;
    }
    e.preventDefault();
  });
  d.addEventListener("focusin", wake);
  // Escape and the back gesture arrive as a close request.
  d.addEventListener("cancel", (e) => {
    e.preventDefault();
    dismiss();
  });
  d.addEventListener("close", destroy);

  // ----- pointers -----------------------------------------------------------------------------------------
  const points = new Map<number, { x: number; y: number }>();
  let press: { x: number; y: number; t: number; tx: number; ty: number; on: boolean; moved: number; axis: "" | "x" | "y"; idle: boolean } | null = null;
  let pinch: { dist: number; z: number; tx: number; ty: number; ox: number; oy: number; mx: number; my: number } | null = null;
  let tapped: { t: number; x: number; y: number } | null = null;
  const two = () => {
    const [a, b] = points.values();
    return { dist: Math.hypot(a!.x - b!.x, a!.y - b!.y), x: (a!.x + b!.x) / 2, y: (a!.y + b!.y) / 2 };
  };
  const rest = () => {
    bg.style.opacity = "";
    d.classList.remove("gw-box-dragging");
  };

  stage.addEventListener("pointerdown", (e) => {
    if (e.button || closing) return;
    try {
      stage.setPointerCapture(e.pointerId);
    } catch {
      // A pointer without capture.
    }
    points.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const s = current_();
    const wasIdle = d.classList.contains("gw-box-idle");
    if (points.size === 1) {
      press = { x: e.clientX, y: e.clientY, t: e.timeStamp, tx: s.tx, ty: s.ty, on: !!(e.target as Element).closest(".gw-box-frame"), moved: 0, axis: "", idle: wasIdle };
    } else if (points.size === 2) {
      const m = two();
      const [ox, oy] = fromCentre(s, m.x, m.y);
      pinch = { dist: m.dist, z: s.z, tx: s.tx, ty: s.ty, ox, oy, mx: m.x, my: m.y };
      press = null;
      track(0, true);
      rest();
    }
  });

  stage.addEventListener("pointermove", (e) => {
    if (!points.has(e.pointerId) || closing) return;
    points.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const s = current_();
    if (pinch && points.size >= 2) {
      const m = two();
      // Past the ends it gives a little.
      const z = rubber((pinch.z * m.dist) / (pinch.dist || 1), 1, most(s), 0.35);
      const next = zoomAround(pinch.z, pinch.tx, pinch.ty, z, pinch.ox, pinch.oy);
      s.z = z;
      s.tx = next.tx + m.x - pinch.mx;
      s.ty = next.ty + m.y - pinch.my;
      apply(s, false);
      return;
    }
    if (!press) return;
    const dx = e.clientX - press.x;
    const dy = e.clientY - press.y;
    press.moved = Math.max(press.moved, Math.hypot(dx, dy));
    if (press.moved < 8) return;
    if (s.z > 1.001) {
      const lim = panLimit(s.z, s.box.w, s.box.h, screen.w, screen.h);
      s.tx = rubber(press.tx + dx, -lim.x, lim.x);
      s.ty = rubber(press.ty + dy, -lim.y, lim.y);
      apply(s, false);
      return;
    }
    press.axis ||= Math.abs(dx) > Math.abs(dy) ? "x" : "y";
    if (press.axis === "x") {
      // With no picture that way it gives a little and springs back.
      track((dx > 0 && at === 0) || (dx < 0 && at === items.length - 1) ? dx * 0.3 : dx, false);
    } else {
      const down = Math.max(0, dy);
      const k = 1 - Math.min(down / screen.h, 0.5) * 0.5;
      const y = dy < 0 ? dy * 0.3 : dy;
      s.frame.style.transform = `translate(${dx * 0.6 + (s.box.w * (1 - k)) / 2}px,${y + (s.box.h * (1 - k)) / 2}px) scale(${k})`;
      bg.style.opacity = String(clamp(1 - down / (screen.h * 0.6), 0, 1));
      d.classList.toggle("gw-box-idle", down > 8);
    }
  });

  const end = (e: PointerEvent, cancelled: boolean) => {
    if (!points.delete(e.pointerId) || closing) return;
    const s = current_();
    if (pinch) {
      if (points.size >= 2) return;
      pinch = null;
      view(s, s.z, s.tx, s.ty, true);
      // The finger still down goes on dragging.
      const left = [...points.values()][0];
      press = left ? { x: left.x, y: left.y, t: 0, tx: s.tx, ty: s.ty, on: true, moved: 99, axis: "", idle: false } : null;
      if (s.z <= 1.001) press = null;
      return;
    }
    const p = press;
    press = null;
    if (!p) return;
    const dx = e.clientX - p.x;
    const dy = e.clientY - p.y;
    if (!cancelled && p.moved < 10 && e.timeStamp - p.t < 500) {
      tap(e, p.on, p.idle);
      return;
    }
    if (s.z > 1.001) {
      view(s, s.z, s.tx, s.ty, true);
      return;
    }
    const swipe = cancelled ? 0 : readSwipe(dx, dy, e.timeStamp - p.t);
    if (p.axis === "y") {
      if (swipe === "close") {
        dismiss();
        return;
      }
      rest();
      d.classList.remove("gw-box-idle");
      apply(s, true);
    } else if (p.axis === "x") {
      go(typeof swipe === "number" ? swipe : 0);
    }
  };
  stage.addEventListener("pointerup", (e) => end(e, false));
  stage.addEventListener("pointercancel", (e) => end(e, true));

  function tap(e: PointerEvent, onPicture: boolean, wasIdle: boolean) {
    // Off the picture: close.
    if (!onPicture) {
      dismiss();
      return;
    }
    const s = current_();
    // A tall or wide picture that stays small at the usual step goes to its real pixels.
    const toggle = () => (s.z > 1.001 ? view(s, 1, 0, 0, true) : zoomAt(Math.max(TAP_ZOOM, Math.min(s.w / s.box.w, screen.w / s.box.w)), e.clientX, e.clientY, true));
    if (e.pointerType === "mouse") {
      toggle();
    } else if (tapped && e.timeStamp - tapped.t < 320 && Math.hypot(e.clientX - tapped.x, e.clientY - tapped.y) < 40) {
      tapped = null;
      toggle();
    } else {
      tapped = { t: e.timeStamp, x: e.clientX, y: e.clientY };
      // One finger tap puts the controls away, or brings them back.
      if (!wasIdle) {
        clearTimeout(idle);
        d.classList.add("gw-box-idle");
      }
    }
  }
  d.addEventListener("pointermove", wake);
  d.addEventListener("pointerdown", wake);
  stage.addEventListener("wheel", (e) => {
    e.preventDefault();
    if (closing) return;
    wake();
    const delta = e.deltaY * (e.deltaMode === 1 ? 16 : 1);
    zoomAt(current_().z * Math.exp(-delta * (e.ctrlKey ? 0.01 : 0.002)), e.clientX, e.clientY, false);
  }, { passive: false });

  function resize() {
    if (closing) return;
    screen = { w: stage.clientWidth || window.innerWidth, h: stage.clientHeight || window.innerHeight };
    // Room for the longest caption, the same for every picture of the set.
    const longest = items.reduce((a, it) => (it.caption.length > a.length ? it.caption : a), "");
    const now = cap.textContent;
    cap.textContent = longest;
    reserve = longest ? foot.offsetHeight + 16 : 0;
    cap.textContent = now;
    for (const s of slides.values()) {
      unzoom(s, false);
      place(s);
    }
    if (slides.has(at)) {
      track(0, false);
      controls();
    }
  }

  // ----- opening ------------------------------------------------------------------------------------------
  current = { root, destroy, back: dismiss };
  const from = placeOf(items[at]!.img);
  const bar = window.innerWidth - html.clientWidth;
  // The page behind stays where it is, with the scrollbar's room kept.
  if (bar > 0) html.style.scrollbarGutter = "stable";
  html.style.overflow = "hidden";
  document.body.appendChild(d);
  d.showModal();
  // A keyboard press puts the focus on Close; a mouse or finger leaves it on the dialog, so the controls can rest.
  if (byKey) shut.focus();
  else d.focus();
  resize();
  build();
  show(false);
  track(0, false);
  window.addEventListener("resize", resize);
  wake();
  const s = current_();
  if (from && !still()) {
    const [frame, img] = flight(s.box, from, { r: s.box, i: s.box, rad: 0 });
    opening = Promise.all([animate(s.frame, frame, OPEN_MS), animate(s.img, img, OPEN_MS), ...[bg, ...d.querySelectorAll(".gw-box-ui")].map((el) => animate(el, [{ opacity: 0 }, {}], OPEN_MS))]);
  } else {
    opening = animate(d, [{ opacity: 0 }, { opacity: 1 }], 120);
  }
  hide(items[at]!.img);
  enter();
}
