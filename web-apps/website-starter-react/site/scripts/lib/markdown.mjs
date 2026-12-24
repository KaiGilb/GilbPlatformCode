// What the site adds to Markdown and MDX.

/**
 * Pictures on lines of their own are blocks: one stands alone, two or three with no blank line between
 * them stand side by side.
 */
export function rehypePictures() {
  const isSpace = (node) => (node.type === 'text' && !node.value.trim()) || (node.type === 'element' && node.tagName === 'br')
  const isPicture = (node) => (node.type === 'element' && node.tagName === 'img') || (node.type === 'mdxJsxTextElement' && node.name === 'Picture')
  const mark = (node, key) => {
    if (node.type === 'element') node.properties = { ...node.properties, [key]: '' }
    else node.attributes.push({ type: 'mdxJsxAttribute', name: key, value: '' })
  }
  const isLink = (node) => (node.type === 'element' && node.tagName === 'a') || node.name === 'a'
  const walk = (node, linked = false) => {
    // A picture inside a link goes where the link goes: it does not open.
    if (linked && isPicture(node)) mark(node, 'data-no-zoom')
    if (!node.children) return
    node.children = node.children.map((child) => {
      walk(child, linked || isLink(node))
      if (child.type !== 'element' || child.tagName !== 'p') return child
      const rest = child.children.filter((c) => !isSpace(c))
      if (!rest.length || !rest.every(isPicture)) return child
      if (rest.length === 1) {
        mark(rest[0], 'data-block')
        return rest[0]
      }
      rest.forEach((c) => mark(c, 'data-row'))
      return { type: 'element', tagName: 'div', properties: { className: ['pictures'] }, children: rest }
    })
  }
  return (tree) => {
    walk(tree)
  }
}

/**
 * No link inside a link. Markdown makes a bare address (name@example.com, www.example.com) a link also
 * where it already is the words of an <a> or <A>: the inner link is taken away and its words are kept.
 */
export function rehypeNoLinkInLink() {
  const isLink = (node) => (node.type === 'element' && node.tagName === 'a') || node.name === 'a' || node.name === 'A'
  const walk = (node, linked) => {
    if (!node.children) return
    node.children = node.children.flatMap((child) => {
      walk(child, linked || isLink(child))
      return linked && child.type === 'element' && child.tagName === 'a' ? child.children : [child]
    })
  }
  return (tree) => {
    walk(tree, false)
  }
}

/**
 * A FeatureGrid that opens a page gets `priority`, so its first pictures are not loaded late. Only a
 * heading of the SectionHeading kind, Reveal around it, and plain text may stand before it.
 */
export function rehypeFirstGrid() {
  const hasPicture = (node) => (node.type === 'element' && node.tagName === 'img') || node.name === 'Picture' || Boolean(node.children?.some(hasPicture))
  // True once the search is over.
  const search = (node) => {
    for (const child of node.children ?? []) {
      if (child.type !== 'mdxJsxFlowElement') {
        if (hasPicture(child)) return true
      } else if (child.name === 'FeatureGrid') {
        if (!child.attributes.some((a) => a.name === 'priority')) child.attributes.push({ type: 'mdxJsxAttribute', name: 'priority', value: null })
        return true
      } else if (child.name === 'Reveal') {
        if (search(child)) return true
      } else if (child.name !== 'SectionHeading') return true
    }
    return false
  }
  return (tree, file) => {
    // A post opens with its own header and cover.
    if (!/[\\/]content[\\/](?:[a-z-]+[\\/])?blog[\\/]/.test(file?.path ?? '')) search(tree)
  }
}

/** Words of a page's text, at 200 a minute: `export const readingMinutes`. */
export function remarkReadingTime() {
  return (tree) => {
    let words = 0
    const count = (node) => {
      if (node.type === 'yaml' || node.type === 'mdxjsEsm') return
      if (node.type === 'text' || node.type === 'inlineCode' || node.type === 'code') words += node.value.split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w)).length
      node.children?.forEach(count)
    }
    count(tree)
    const value = Math.max(1, Math.round(words / 200))
    tree.children.push({
      type: 'mdxjsEsm',
      value: '',
      data: {
        estree: {
          type: 'Program',
          sourceType: 'module',
          body: [{ type: 'ExportNamedDeclaration', specifiers: [], declaration: { type: 'VariableDeclaration', kind: 'const', declarations: [{ type: 'VariableDeclarator', id: { type: 'Identifier', name: 'readingMinutes' }, init: { type: 'Literal', value } }] } }],
        },
      },
    })
  }
}
