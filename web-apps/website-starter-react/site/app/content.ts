// Every file in content/ is a page. Adding a file is the only step.
import type { ComponentType } from 'react'
import { routeOfFile } from '../scripts/lib/route-of-file.mjs'

export interface Frontmatter {
  title?: string
  description?: string
  image?: string
  imageAlt?: string
  noindex?: boolean
  order?: number
}

export interface Page {
  route: string
  file: string
  meta: Frontmatter
  Content: ComponentType<{ components?: Record<string, unknown> }>
}

type Module = { default: Page['Content']; frontmatter?: Frontmatter }

const modules = import.meta.glob<Module>(['../content/**/*.{md,mdx}', '!../content/**/_*'], { eager: true })

export const pages: Page[] = Object.entries(modules).map(([path, module]) => {
  const file = path.replace('../content/', '')
  return { route: routeOfFile(file), file: `content/${file}`, meta: module.frontmatter ?? {}, Content: module.default }
})

export function findPage(pathname: string): Page | undefined {
  const route = pathname.replace(/\/*$/, '/')
  return pages.find((p) => p.route === route)
}
