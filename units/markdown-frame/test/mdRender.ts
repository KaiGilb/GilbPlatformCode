// The whole path in one call (parse, then build): what the tests use. The viewer itself parses in a Worker.
import { parseMarkdown } from "../src/mdParse";
import { buildDom, frontBlock } from "../src/mdDom";

/** The page's content for a note's text. Null when the tree is over the node limit. */
export function renderMarkdown(doc: Document, text: string): HTMLElement | null {
  const parsed = parseMarkdown(text);
  if (!parsed) return null;
  const page = doc.createElement("div");
  page.className = "page";
  if (parsed.rows.length > 0) page.appendChild(frontBlock(doc, parsed.rows));
  page.appendChild(buildDom(doc, parsed.tree));
  if (page.childNodes.length === 0) {
    const empty = doc.createElement("p");
    empty.className = "quiet";
    empty.textContent = "This file is empty.";
    page.appendChild(empty);
  }
  return page;
}
