// A part that is alive with React in the visitor's browser. The page gets its finished HTML;
// the script app/islands/<name>.tsx takes it over when it comes near the view.
import { type ComponentType, useId } from 'react'
import { renderToString } from 'react-dom/server'

const modules = import.meta.glob<{ default: ComponentType<any> }>('../islands/*.tsx', { eager: true })

export interface IslandProps {
  name: string
  /** Plain data only: it travels to the browser as JSON. */
  props?: Record<string, unknown>
  /** Start at once instead of when the element comes near the view. */
  eager?: boolean
}

function toJson(name: string, props: Record<string, unknown>): string {
  return JSON.stringify(props, (key, value) => {
    if (typeof value === 'function' || typeof value === 'symbol' || (value && typeof value === 'object' && '$$typeof' in value)) {
      throw new Error(`The island "${name}" got "${key}", which is not plain data.`)
    }
    return value
  })
}

export function Island({ name, props = {}, eager = false }: IslandProps) {
  const prefix = useId()
  const json = toJson(name, props)
  let html = ''
  if (import.meta.env.SSR) {
    const module = modules[`../islands/${name}.tsx`]
    if (!module) throw new Error(`There is no island "${name}": app/islands/${name}.tsx is missing.`)
    const Component = module.default
    // Rendered on its own, so the browser can take over exactly this HTML.
    html = renderToString(<Component {...JSON.parse(json)} />, { identifierPrefix: prefix })
  }
  return (
    <div
      data-island={name}
      data-props={json}
      data-prefix={prefix}
      data-eager={eager ? '' : undefined}
      suppressHydrationWarning
      dangerouslySetInnerHTML={{ __html: html }}
    />
  )
}
