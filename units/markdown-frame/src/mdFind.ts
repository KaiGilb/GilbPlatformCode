// Find inside the Markdown viewer's own page (it runs in the sealed frame). The matches of a text node are wrapped in `<mark class="find">`
// (made with createElement and textContent, never innerHTML); the one the person is at is `mark.find.cur`. The app asks by command
// (find, findNext, findPrev, findClose, as the PDF and Word viewers are asked) and reads `{matches, match}` in the viewer's state.
// A match that runs across two elements (a word half in bold) is not found; the person sees only what is in one run of text.

/** More matches than this are not marked (a one-letter search in a big note must not make a hundred thousand elements). */
export const MAX_MD_MATCHES = 2000;

type Report = (state: Record<string, number>) => void;

export type MdFinder = {
  find: (query: string) => void;
  next: () => void;
  prev: () => void;
  close: () => void;
  /** Search again for the last query, keeping the place (the page was still being built when it was asked). */
  refresh: () => void;
};

const escapeRe = (q: string) => q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** The text nodes under `root` that are not already a match. */
function textNodes(doc: Document, root: HTMLElement): Text[] {
  const out: Text[] = [];
  const walker = doc.createTreeWalker(root, 4 /* NodeFilter.SHOW_TEXT */);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    if ((n.nodeValue ?? "") !== "" && !(n.parentElement?.classList.contains("find") ?? false)) out.push(n as Text);
  }
  return out;
}

/** Wrap each match of `re` in one text node; returns the marks made, in order, until `room` is used up. */
function markNode(doc: Document, node: Text, re: RegExp, room: number): HTMLElement[] {
  const text = node.nodeValue ?? "";
  const marks: HTMLElement[] = [];
  const parts: Array<string | HTMLElement> = [];
  let from = 0;
  re.lastIndex = 0;
  for (let m = re.exec(text); m && marks.length < room; m = re.exec(text)) {
    if (m.index > from) parts.push(text.slice(from, m.index));
    const mark = doc.createElement("mark");
    mark.className = "find";
    mark.textContent = m[0];
    parts.push(mark);
    marks.push(mark);
    from = m.index + m[0].length;
  }
  if (marks.length === 0) return marks;
  if (from < text.length) parts.push(text.slice(from));
  node.replaceWith(...parts);
  return marks;
}

function unmark(root: HTMLElement): void {
  const parents = new Set<Node>();
  root.querySelectorAll("mark.find").forEach((m) => {
    if (m.parentNode) parents.add(m.parentNode);
    m.replaceWith(m.textContent ?? "");
  });
  parents.forEach((p) => p.normalize());
}

/** Mark every match of `query` on the page (up to the cap), in text order. */
function markAll(doc: Document, root: HTMLElement, query: string): HTMLElement[] {
  const marks: HTMLElement[] = [];
  if (query === "") return marks;
  const re = new RegExp(escapeRe(query), "gi");
  for (const node of textNodes(doc, root)) {
    if (marks.length >= MAX_MD_MATCHES) break;
    marks.push(...markNode(doc, node, re, MAX_MD_MATCHES - marks.length));
  }
  return marks;
}

export function createMdFinder(doc: Document, root: HTMLElement, report: Report): MdFinder {
  let marks: HTMLElement[] = [];
  let at = 0;
  let last = "";
  const show = () => {
    marks.forEach((m, i) => m.classList.toggle("cur", i === at));
    marks[at]?.scrollIntoView?.({ block: "center" });
    report({ matches: marks.length, match: marks.length > 0 ? at + 1 : 0 });
  };
  const search = (query: string, keep: number) => {
    unmark(root);
    last = query;
    marks = markAll(doc, root, query);
    at = Math.min(keep, Math.max(0, marks.length - 1));
    if (query === "") report({});
    else show();
  };
  const move = (dir: 1 | -1) => {
    if (marks.length === 0) return;
    at = (at + dir + marks.length) % marks.length;
    show();
  };
  return {
    find: (q) => search(q.slice(0, 200), 0),
    next: () => move(1),
    prev: () => move(-1),
    close: () => search("", 0),
    refresh: () => last !== "" && search(last, at),
  };
}

type FindHost = {
  send: (m: Record<string, unknown>) => void;
  onCmd: (f: (name: string, value?: number | string | boolean) => void) => void;
};

/** Wire the finder to the app's commands and the find key (Ctrl or Cmd with F asks the app to open its Find box). */
export function attachMdFind(doc: Document, page: HTMLElement, host: FindHost): MdFinder {
  const finder = createMdFinder(doc, page, (state) => host.send({ type: "state", state }));
  host.onCmd((name, value) => {
    if (name === "find") finder.find(typeof value === "string" ? value : "");
    else if (name === "findNext") finder.next();
    else if (name === "findPrev") finder.prev();
    else if (name === "findClose") finder.close();
  });
  doc.addEventListener("keydown", (e) => {
    if ((e.ctrlKey || e.metaKey) && !e.altKey && (e.key === "f" || e.key === "F")) {
      e.preventDefault();
      host.send({ type: "wantFind" });
    }
  });
  return finder;
}
