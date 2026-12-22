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
