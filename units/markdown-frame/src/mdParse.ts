// The Markdown parser, run only inside the viewer's Worker: text in, a small tree out.
import { unified } from "unified";
import remarkParse from "remark-parse";
import remarkGfm from "remark-gfm";
import remarkRehype from "remark-rehype";
import { prepareTree, splitFrontMatter, type FrontRow, type HNode, type MdNode } from "./mdCore";

export type Parsed = { rows: FrontRow[]; tree: HNode };

// The only properties the page builder reads; everything else (positions, data) is left behind so the tree is small to send.
const KEEP = new Set(["alt", "checked", "href", "className", "dataCallout", "id", "start", "align"]);

/** The properties of an element that the page builder reads. */
function keptProps(props: Record<string, unknown> | undefined): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const k of Object.keys(props ?? {})) if (KEEP.has(k)) out[k] = props![k];
  return out;
}

/** An empty copy of one node (its children are filled later), or the copy with its value. */
function shallowCopy(kid: HNode): HNode {
  const copy: HNode = { type: kid.type };
  if (kid.type === "text") copy.value = kid.value;
  else if (kid.type === "element") {
    copy.tagName = kid.tagName;
    copy.properties = keptProps(kid.properties);
    copy.children = [];
  } else if (kid.children) copy.children = [];
  return copy;
}

/** A copy of the tree without positions and unused properties, made with an explicit stack. */
export function compactTree(root: HNode): HNode {
  const out: HNode = { type: root.type, children: [] };
  const stack: Array<{ from: HNode; to: HNode }> = [{ from: root, to: out }];
  while (stack.length > 0) {
    const { from, to } = stack.pop()!;
    for (const kid of from.children ?? []) {
      const copy = shallowCopy(kid);
      if (copy.children) stack.push({ from: kid, to: copy });
      (to.children ??= []).push(copy);
    }
  }
  return out;
}

/** Null when the tree is over the node limit. */
export function parseMarkdown(text: string): Parsed | null {
  const { rows, rest } = splitFrontMatter(text);
  const processor = unified().use(remarkParse).use(remarkGfm).use(remarkRehype);
  const mdast = processor.parse(rest) as unknown as MdNode;
  if (prepareTree(mdast) < 0) return null;
  const hast = processor.runSync(mdast as never) as unknown as HNode;
  return { rows, tree: compactTree(hast) };
}
