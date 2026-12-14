// The parts of the Markdown viewer that touch no DOM and no parser: front matter, the tree changes and the limits.
// Shared by the worker (which parses) and the frame (which builds the page), so neither carries the other's code.

/** Nesting deeper than this is drawn as plain text, so a hostile file cannot overflow the stack. */
export const MAX_DEPTH = 60;
/** More nodes than this is too big to show here. */
export const MAX_NODES = 400_000;

export type MdNode = {
  type: string;
  value?: string;
  children?: MdNode[];
  data?: { hName?: string; hProperties?: Record<string, unknown> };
};
export type HNode = {
  type: string;
  value?: string;
  tagName?: string;
  properties?: Record<string, unknown>;
  children?: HNode[];
};

// ---------- front matter ----------

export type FrontRow = { key: string; value: string };

export function splitFrontMatter(text: string): { rows: FrontRow[]; rest: string } {
  const m = /^---[ \t]*\r?\n([\s\S]*?)\r?\n(?:---|\.\.\.)[ \t]*(?:\r?\n|$)/.exec(text);
  if (!m) return { rows: [], rest: text };
  const rows: FrontRow[] = [];
  const clean = (v: string) => {
    const t = v.trim();
    if (t.startsWith("[") && t.endsWith("]")) return t.slice(1, -1).split(",").map((x) => x.trim().replace(/^["']|["']$/g, "")).join(", ");
    return t.replace(/^["']|["']$/g, "");
  };
  for (const line of m[1]!.split(/\r?\n/)) {
    const kv = /^([^\s:#-][^:]{0,59}):(?:\s+(.*)|\s*)$/.exec(line);
    if (kv) {
      rows.push({ key: kv[1]!.trim(), value: clean(kv[2] ?? "") });
    } else if (rows.length > 0 && line.trim() !== "") {
      const last = rows[rows.length - 1]!;
      const item = clean(line.trim().replace(/^-\s+/, ""));
      last.value = last.value ? `${last.value}, ${item}` : item;
    }
  }
  if (rows.length === 0) return { rows: [], rest: text };
  return { rows, rest: text.slice(m[0].length) };
}

// ---------- mdast changes ----------

const WIKI = /(!?)\[\[([^\]\n|]{1,200})(?:\|([^\]\n]{1,200}))?\]\]|==([^=\n][^\n]{0,500}?)==/g;

function textNode(value: string): MdNode {
  return { type: "text", value };
}

/** Wikilinks, embeds and ==marks== in a text value, as nodes. Null when it holds none. */
function splitText(value: string): MdNode[] | null {
  WIKI.lastIndex = 0;
  let last = 0;
  let m: RegExpExecArray | null;
  const out: MdNode[] = [];
  while ((m = WIKI.exec(value))) {
    if (m.index > last) out.push(textNode(value.slice(last, m.index)));
    if (m[4] !== undefined) {
      out.push({ type: "mark", data: { hName: "mark" }, children: [textNode(m[4])] });
    } else if (m[1] === "!") {
      out.push({ type: "embed", data: { hName: "span", hProperties: { className: ["embed"] } }, children: [textNode(`Embedded: ${(m[3] ?? m[2]!).trim()}`)] });
    } else {
      out.push({ type: "wikilink", data: { hName: "span", hProperties: { className: ["wikilink"] } }, children: [textNode((m[3] ?? m[2]!).trim())] });
    }
    last = m.index + m[0].length;
  }
  if (out.length === 0) return null;
  if (last < value.length) out.push(textNode(value.slice(last)));
  return out;
}

const FLOW_PARENTS = new Set(["root", "blockquote", "listItem", "footnoteDefinition"]);
const CALLOUT = /^\[!([A-Za-z][\w-]{0,30})\][+-]?[ \t]*([^\n]*)(?:\n|$)/;

/**
 * One pass, no recursion: limit the depth, turn html into text, find callouts, wikilinks and marks.
 * Returns the node count, or -1 when it is over MAX_NODES.
 */
export function prepareTree(rootNode: MdNode): number {
  let count = 0;
  const stack: Array<{ node: MdNode; depth: number }> = [{ node: rootNode, depth: 0 }];
  while (stack.length > 0) {
    const { node: parent, depth } = stack.pop()!;
    const kids = parent.children;
    if (!kids) continue;
    if (depth >= MAX_DEPTH) {
      parent.children = [textNode(flatText(parent))];
      continue;
    }
    const next: MdNode[] = [];
    for (const kid of kids) {
      if (++count > MAX_NODES) return -1;
      next.push(...prepareKid(parent, kid, stack, depth));
    }
    parent.children = next;
  }
  return count;
}

/** What one child becomes: html turns to text, a long-enough text is split for wikilinks and marks, a block quote may be a callout; its children are queued. */
function prepareKid(parent: MdNode, kid: MdNode, stack: Array<{ node: MdNode; depth: number }>, depth: number): MdNode[] {
  if (kid.type === "html") {
    const t = textNode(kid.value ?? "");
    return [FLOW_PARENTS.has(parent.type) ? { type: "paragraph", children: [t] } : t];
  }
  if (kid.type === "text" && typeof kid.value === "string" && kid.value.length <= 100_000) return splitText(kid.value) ?? [kid];
  if (kid.type === "blockquote") markCallout(kid);
  if (kid.children) stack.push({ node: kid, depth: depth + 1 });
  return [kid];
}

/** The text under a node, without recursion. */
function flatText(node: MdNode): string {
  const parts: string[] = [];
  const stack: MdNode[] = [node];
  let size = 0;
  while (stack.length > 0 && size < 20_000) {
    const n = stack.pop()!;
    if (typeof n.value === "string") {
      parts.push(n.value);
      size += n.value.length;
    }
    if (n.children) for (let i = n.children.length - 1; i >= 0; i--) stack.push(n.children[i]!);
  }
  return parts.join(" ").slice(0, 20_000);
}

function markCallout(quote: MdNode): void {
  const para = quote.children?.[0];
  const first = para?.type === "paragraph" ? para.children?.[0] : undefined;
  if (!para || !first || first.type !== "text" || typeof first.value !== "string") return;
  const m = CALLOUT.exec(first.value);
  if (!m) return;
  const kind = m[1]!.toLowerCase();
  const title = (m[2] ?? "").trim() || kind.charAt(0).toUpperCase() + kind.slice(1);
  const rest = first.value.slice(m[0].length);
  const body: MdNode[] = [];
  if (rest !== "") body.push(textNode(rest));
  body.push(...(para.children ?? []).slice(1));
  const titleNode: MdNode = {
    type: "calloutTitle",
    data: { hName: "div", hProperties: { className: ["callout-title"] } },
    children: [{ type: "strong", children: [textNode(title)] }],
  };
  const out: MdNode[] = [titleNode];
  if (body.length > 0) out.push({ type: "paragraph", children: body });
  out.push(...(quote.children ?? []).slice(1));
  quote.children = out;
  quote.data = { hName: "div", hProperties: { className: ["callout"], dataCallout: kind } };
}


export function slug(text: string): string {
  return text
    .toLowerCase()
    .trim()
    .replace(/[^\p{L}\p{N}\s-]/gu, "")
    .replace(/\s+/g, "-")
    .slice(0, 80);
}
