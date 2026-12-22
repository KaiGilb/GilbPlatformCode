import { type ComponentType, createElement } from 'react'
import { createRoot, hydrateRoot } from 'react-dom/client'

export function hydrate(element: HTMLElement, Component: ComponentType<any>): void {
  const props = JSON.parse(element.dataset.props ?? '{}') as Record<string, unknown>
  const node = createElement(Component, props)
  const options = { identifierPrefix: element.dataset.prefix }
  // A built page always holds the island's HTML. In dev, a page drawn in the browser does not.
  if (element.firstChild) hydrateRoot(element, node, options)
  else createRoot(element, options).render(node)
}
