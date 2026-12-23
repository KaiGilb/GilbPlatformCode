/**
 * The share row's script, plain TypeScript with no framework. The share links work without it. It adds
 * the two buttons that cannot work without a script, copy-link and the phone's own share sheet, so that no
 * dead button ever shows. Every word comes from the row's data attributes.
 */
export interface EnhanceOptions {
  /** Told whether the clipboard took the address. */
  onCopy?: (ok: boolean) => void;
}

interface State {
  options: EnhanceOptions;
  off: () => void;
}

// A mark on the element itself, shared by every copy of this module on the page.
const KEY = Symbol.for("gw-share-buttons");
type Marked = HTMLElement & { [KEY]?: State };

const COPY_ICON = "M3.9 12c0-1.71 1.39-3.1 3.1-3.1h4V7H7c-2.76 0-5 2.24-5 5s2.24 5 5 5h4v-1.9H7c-1.71 0-3.1-1.39-3.1-3.1zM8 13h8v-2H8v2zm9-6h-4v1.9h4c1.71 0 3.1 1.39 3.1 3.1s-1.39 3.1-3.1 3.1h-4V17h4c2.76 0 5-2.24 5-5s-2.24-5-5-5z";
const SHARE_ICON = "M18 16.08c-.76 0-1.44.3-1.96.77L8.91 12.7c.05-.23.09-.46.09-.7s-.04-.47-.09-.7l7.05-4.11c.54.5 1.25.81 2.04.81 1.66 0 3-1.34 3-3s-1.34-3-3-3-3 1.34-3 3c0 .24.04.47.09.7L8.04 9.81C7.5 9.31 6.79 9 6 9c-1.66 0-3 1.34-3 3s1.34 3 3 3c.79 0 1.5-.31 2.04-.81l7.12 4.16c-.05.21-.08.43-.08.65 0 1.61 1.31 2.92 2.92 2.92s2.92-1.31 2.92-2.92-1.31-2.92-2.92-2.92z";

function button(name: string, path: string, act: () => void) {
  const b = Object.assign(document.createElement("button"), { type: "button", className: "gw-share-btn" });
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("focusable", "false");
  const p = svg.appendChild(document.createElementNS(svg.namespaceURI, "path"));
  p.setAttribute("d", path);
  b.append(svg, Object.assign(document.createElement("span"), { className: "gw-share-sr", textContent: name }));
  b.addEventListener("click", act);
  return b;
}

/**
 * Adds the buttons to one share row. A second call adds nothing (it only takes over given options).
 * Returns a function that takes them off again.
 */
export function enhanceShareButtons(root: HTMLElement, options: EnhanceOptions = {}): () => void {
  const marked = root as Marked;
  const had = marked[KEY];
  if (had) {
    Object.assign(had.options, options);
    return had.off;
  }
  const own = root.querySelector(".gw-share-own");
  const status = root.querySelector(".gw-share-status");
  if (!own || !status) return () => {};
  const data = root.dataset;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let field: HTMLInputElement | undefined;
  let gone = false;

  const say = (words: string, kind: "" | "failed") => {
    status.textContent = words;
    status.classList.toggle("gw-share-sr", !words);
    status.classList.toggle("gw-share-failed", kind === "failed");
  };

  const copy = async () => {
    clearTimeout(timer);
    try {
      await navigator.clipboard.writeText(data.url!);
    } catch {
      if (gone) return;
      // Denied, an old browser or a page that is not secure: say so and show the address, selected.
      say(data.failed!, "failed");
      if (!field) {
        field = Object.assign(document.createElement("input"), { type: "text", readOnly: true, className: "gw-share-field", value: data.url });
        field.setAttribute("aria-label", data.fieldLabel!);
        field.addEventListener("focus", () => field?.select());
        root.append(field);
      }
      field.focus();
      field.select();
      state.options.onCopy?.(false);
      return;
    }
    if (gone) return;
    field?.remove();
    field = undefined;
    say(data.copied!, "");
    state.options.onCopy?.(true);
    timer = setTimeout(() => say("", ""), Number(data.reset));
  };

  const added = [button(data.copyLabel!, COPY_ICON, copy)];
  const shared = { url: data.url, title: data.title };
  // The share sheet only where the browser has one, and unless its words are empty.
  if (data.shareLabel && typeof navigator.share === "function") {
    // A visitor who closes the sheet is not an error.
    added.push(button(data.shareLabel, SHARE_ICON, () => void navigator.share(shared).catch(() => {})));
  }
  own.append(...added);

  const state: State = {
    options: { ...options },
    off: () => {
      if (marked[KEY] !== state) return;
      gone = true;
      clearTimeout(timer);
      for (const b of added) b.remove();
      field?.remove();
      say("", "");
      delete marked[KEY];
    },
  };
  marked[KEY] = state;
  return state.off;
}

/** Does the same for every share row under `scope` that does not have the script yet. */
export function enhanceAllShareButtons(scope: ParentNode = document): () => void {
  const offs = Array.from(scope.querySelectorAll<HTMLElement>('[data-enhance="share-buttons"]'))
    .filter((el) => !(el as Marked)[KEY])
    .map((el) => enhanceShareButtons(el));
  return () => offs.forEach((off) => off());
}
