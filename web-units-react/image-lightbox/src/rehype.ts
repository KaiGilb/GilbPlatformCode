/**
 * For content made into HTML at build time (Markdown, MDX): makes every picture a link to its file, so it
 * opens large also with scripts off. Put the article's element under `data-enhance="image-lightbox"`.
 * Left alone: a picture without alt text, one already inside a link, and one under `data-lightbox="off"`.
 */
interface Node {
  type: string;
  tagName?: string;
  name?: string | null;
  properties?: Record<string, unknown>;
  children?: Node[];
}

export function rehypeLightbox(options: { open?: string } = {}) {
  const open = options.open ?? "open larger";
  const walk = (node: Node) => {
    if (!node.children) return;
    node.children = node.children.map((child) => {
      if (child.tagName === "a" || child.name === "a" || child.properties?.dataLightbox === "off") return child;
      const src = child.properties?.src;
      const alt = String(child.properties?.alt ?? "").trim();
      if (child.tagName !== "img" || typeof src !== "string" || !alt) {
        walk(child);
        return child;
      }
      return { type: "element", tagName: "a", properties: { href: src, dataLightbox: "", ariaLabel: `${alt}, ${open}` }, children: [child] };
    });
  };
  return (tree: Node) => walk(tree);
}
