declare const __SITE_URL__: string
declare const __TURNSTILE_SITE_KEY__: string

declare module '*.mdx' {
  import type { ComponentType } from 'react'
  export const frontmatter: Record<string, unknown> | undefined
  const Content: ComponentType<{ components?: Record<string, unknown> }>
  export default Content
}
declare module '*.md' {
  import type { ComponentType } from 'react'
  export const frontmatter: Record<string, unknown> | undefined
  const Content: ComponentType<{ components?: Record<string, unknown> }>
  export default Content
}
