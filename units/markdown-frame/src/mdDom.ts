// The Markdown page builder: a hast tree to DOM with createElement and textContent from an allow-list (no innerHTML),
// in slices so a big note never holds the frame's thread for long.
import { MAX_LINK_CHARS } from "@kaigilb/gilbplatformcode-sealed-frame/frameProtocol";
import { slug, type FrontRow, type HNode } from "./mdCore";

const TAGS = new Set([
  "p", "h1", "h2", "h3", "h4", "h5", "h6", "ul", "ol", "li", "blockquote", "pre", "code", "em", "strong", "del", "a", "br", "hr",
  "table", "thead", "tbody", "tr", "th", "td", "sup", "section", "div", "span", "mark", "input", "img",
]);
const CLASSES = new Set(["wikilink", "embed", "callout", "callout-title", "task-list-item", "contains-task-list", "footnotes", "data-footnote-backref"]);


function plainText(node: HNode): string {
  const parts: string[] = [];
  const stack: HNode[] = [node];
  while (stack.length > 0) {
    const n = stack.pop()!;
    if (n.type === "text" && n.value) parts.push(n.value);
    if (n.children) for (let i = n.children.length - 1; i >= 0; i--) stack.push(n.children[i]!);
  }
  return parts.join("");
}

function externalUrl(href: string): string | null {
  if (href.length > MAX_LINK_CHARS) return null;
  try {
    const u = new URL(href);
    return u.protocol === "http:" || u.protocol === "https:" || u.protocol === "mailto:" ? href : null;
  } catch {
    return null;
  }
}

/** Time left is read this often (every N nodes), so the clock is not the cost. */
const CHECK_EVERY = 64;

export type Builder = { step: (budgetMs: number) => boolean };

type Props = Record<string, unknown>;
/** What building one node needs: the document, how to queue a node's children under their parent, and the heading ids already used. */
type Ctx = { doc: Document; push: (kids: HNode[] | undefined, parent: Node) => void; used: Map<string, number> };

/** An image is never loaded: a small note of it stands in its place. */
function addPicture(ctx: Ctx, props: Props, parent: Node): void {
  const alt = typeof props.alt === "string" && props.alt.trim() ? props.alt.trim().slice(0, 200) : "";
  const ph = ctx.doc.createElement("span");
  ph.className = "picture";
  ph.textContent = alt ? `Picture: ${alt}` : "Picture";
  parent.appendChild(ph);
}

function addCheckbox(ctx: Ctx, props: Props, parent: Node): void {
  const box = ctx.doc.createElement("span");
  box.className = "box";
  box.textContent = props.checked ? "☑" : "☐";
  parent.appendChild(box);
}

/** A link is a role=link anchor with its address in a data attribute (the page's own click handler acts on it); a bad address is plain text. */
function linkElement(doc: Document, href: string): HTMLElement {
  const inside = href.startsWith("#");
  if (!inside && !externalUrl(href)) return doc.createElement("span");
  const el = doc.createElement("a");
  el.setAttribute("role", "link");
  el.tabIndex = 0;
  if (inside) el.dataset.jump = href.slice(1);
  else el.dataset.url = href;
  return el;
}

function addLink(ctx: Ctx, node: HNode, props: Props, parent: Node): void {
  const el = linkElement(ctx.doc, typeof props.href === "string" ? props.href : "");
  parent.appendChild(el);
  ctx.push(node.children, el);
}

function addTable(ctx: Ctx, node: HNode, parent: Node): void {
  const wrap = ctx.doc.createElement("div");
  wrap.className = "table-wrap";
  const table = ctx.doc.createElement("table");
  wrap.appendChild(table);
  parent.appendChild(wrap);
  ctx.push(node.children, table);
}

/** A heading's id from its text, made unique within the page. */
function headingId(ctx: Ctx, node: HNode): string {
  const base = slug(plainText(node)) || "section";
  const n = ctx.used.get(base) ?? 0;
  ctx.used.set(base, n + 1);
  return "h-" + (n === 0 ? base : `${base}-${n}`);
}

/** The id an element may keep: a heading's own, or a footnote's `user-content-` one. */
function applyId(ctx: Ctx, el: HTMLElement, tag: string, node: HNode, props: Props): void {
  if (/^h[1-6]$/.test(tag)) el.id = headingId(ctx, node);
  else if ((tag === "li" || tag === "sup" || tag === "a") && typeof props.id === "string" && props.id.startsWith("user-content-")) el.id = props.id.slice(0, 80);
}

/** Only the allow-listed classes and the few properties the page uses are copied onto an element. */
function applyProps(el: HTMLElement, tag: string, props: Props): void {
  const cls = Array.isArray(props.className) ? (props.className as unknown[]).filter((c): c is string => typeof c === "string" && CLASSES.has(c)) : [];
  if (cls.length > 0) el.className = cls.join(" ");
  if (typeof props.dataCallout === "string") el.dataset.callout = props.dataCallout.replace(/[^a-z0-9-]/g, "").slice(0, 30);
  if (tag === "ol" && typeof props.start === "number") el.setAttribute("start", String(Math.trunc(props.start)));
  if ((tag === "th" || tag === "td") && typeof props.align === "string" && /^(left|right|center)$/.test(props.align)) el.dataset.align = props.align;
}

function addElement(ctx: Ctx, node: HNode, tag: string, props: Props, parent: Node): void {
  const el = ctx.doc.createElement(tag);
  applyProps(el, tag, props);
  applyId(ctx, el, tag, node, props);
  parent.appendChild(el);
  ctx.push(node.children, el);
}

/** One node into its parent. A tag that is not on the allow-list is dropped but its children stay. */
function buildNode(ctx: Ctx, node: HNode, parent: Node): void {
  if (node.type === "text") {
    parent.appendChild(ctx.doc.createTextNode(node.value ?? ""));
    return;
  }
  if (node.type !== "element" || !node.tagName) return;
  const tag = node.tagName;
  const props = (node.properties ?? {}) as Props;
  if (!TAGS.has(tag)) ctx.push(node.children, parent);
  else if (tag === "img") addPicture(ctx, props, parent);
  else if (tag === "input") addCheckbox(ctx, props, parent);
  else if (tag === "a") addLink(ctx, node, props, parent);
  else if (tag === "table") addTable(ctx, node, parent);
  else addElement(ctx, node, tag, props, parent);
}

/**
 * Build the page from a hast tree into `into`, with an explicit stack (no recursion), in slices:
 * each `step(budgetMs)` works for about that long and returns true when everything is built.
 */
export function createBuilder(doc: Document, tree: HNode, into: Node): Builder {
  type Frame = { node: HNode; parent: Node };
  const stack: Frame[] = [];
  const push = (kids: HNode[] | undefined, parent: Node) => {
    if (kids) for (let i = kids.length - 1; i >= 0; i--) stack.push({ node: kids[i]!, parent });
  };
  const ctx: Ctx = { doc, push, used: new Map<string, number>() };
  push(tree.children, into);
  // The children of a node are appended in order because the stack is read last-in first-out, in reverse.
  const work = (deadline: number): boolean => {
    let n = 0;
    while (stack.length > 0) {
      if (++n % CHECK_EVERY === 0 && performance.now() >= deadline) return false;
      const { node, parent } = stack.pop()!;
      buildNode(ctx, node, parent);
    }
    return true;
  };
  return { step: (budgetMs) => work(performance.now() + budgetMs) };
}

/** The whole tree at once (tests, and anything small). */
export function buildDom(doc: Document, tree: HNode): DocumentFragment {
  const fragment = doc.createDocumentFragment();
  createBuilder(doc, tree, fragment).step(Number.POSITIVE_INFINITY);
  return fragment;
}

// ---------- the page ----------

export const STYLE = `
*{box-sizing:border-box}
#root{background:var(--paper);color:var(--ink)}
.page{max-width:46rem;margin:0 auto;padding:16px 18px 48px;font-size:15px;line-height:1.6;overflow-wrap:anywhere}
h1,h2,h3,h4,h5,h6{line-height:1.3;margin:1.4em 0 .5em;font-weight:600;color:var(--ink)}
h1{font-size:1.6em}h2{font-size:1.3em}h3{font-size:1.12em}h4,h5,h6{font-size:1em}
.page>:first-child{margin-top:0}
p,ul,ol,pre,blockquote,.table-wrap,.callout{margin:0 0 .9em}
ul,ol{padding-left:1.6em}
li>p{margin:0 0 .3em}
a[role=link]{color:var(--accent-ink);text-decoration:underline;text-underline-offset:2px;cursor:pointer}
a[role=link]:focus-visible{outline:2px solid var(--accent);outline-offset:2px;border-radius:2px}
.wikilink{color:var(--accent-ink);text-decoration:underline;text-decoration-style:dotted;text-underline-offset:2px;cursor:default}
.embed,.picture{display:inline-block;color:var(--ink-faint);border:1px dashed var(--line);border-radius:var(--r-sm);padding:0 .5em;font-size:.9em}
mark{background:var(--accent-soft);color:inherit;border-radius:2px;padding:0 .15em}
mark.find{padding:0;box-shadow:0 0 0 1px var(--accent)}
mark.find.cur{background:var(--accent);color:var(--accent-ink)}
code{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:.9em;background:var(--surface-sunken);border-radius:var(--r-sm);padding:.1em .3em}
pre{background:var(--surface-sunken);border:1px solid var(--line-2);border-radius:var(--r-md);padding:10px 12px;overflow-x:auto;line-height:1.5}
pre code{background:none;padding:0;font-size:.88em}
blockquote{border-left:3px solid var(--line);margin-left:0;padding:0 0 0 1em;color:var(--ink-soft)}
.callout{border:1px solid var(--line);border-left:3px solid var(--accent);border-radius:var(--r-md);background:var(--accent-soft);padding:.5em .9em;color:var(--ink)}
.callout>:last-child{margin-bottom:0}
.callout-title{margin-bottom:.3em}
.table-wrap{overflow-x:auto;max-width:100%}
table{border-collapse:collapse;font-size:.94em}
th,td{border:1px solid var(--line);padding:.35em .7em;text-align:left;vertical-align:top}
th{background:var(--surface-sunken);font-weight:600}
[data-align=right]{text-align:right}[data-align=center]{text-align:center}
hr{border:0;border-top:1px solid var(--line);margin:1.4em 0}
.box{margin-right:.3em}
li.task-list-item,ul.contains-task-list{list-style:none;padding-left:0}
.footnotes{border-top:1px solid var(--line);margin-top:2em;font-size:.9em;color:var(--ink-soft)}
.footnotes h2{font-size:1em}
.front{border:1px solid var(--line-2);background:var(--surface-sunken);border-radius:var(--r-md);padding:.5em .9em;margin:0 0 1.2em;font-size:.88em;color:var(--ink-soft)}
.front div{display:flex;gap:.8em;padding:.1em 0}
.front .k{flex:0 0 7.5em;color:var(--ink-faint)}
.front .v{min-width:0}
.quiet{color:var(--ink-faint)}
@media (max-width:420px){.front div{flex-direction:column;gap:0}.front .k{flex:none}}
`;

export function frontBlock(doc: Document, rows: FrontRow[]): HTMLElement {
  const block = doc.createElement("div");
  block.className = "front";
  for (const row of rows) {
    const line = doc.createElement("div");
    const k = doc.createElement("span");
    k.className = "k";
    k.textContent = row.key;
    const v = doc.createElement("span");
    v.className = "v";
    v.textContent = row.value;
    line.append(k, v);
    block.appendChild(line);
  }
  return block;
}


export function jumpTarget(doc: Document, fragment: string): HTMLElement | null {
  if (fragment.startsWith("user-content-")) return doc.getElementById(fragment);
  let decoded = fragment;
  try {
    decoded = decodeURIComponent(fragment);
  } catch {
    /* keep it as written */
  }
  return doc.getElementById("h-" + slug(decoded)) ?? doc.getElementById("h-" + fragment);
}
