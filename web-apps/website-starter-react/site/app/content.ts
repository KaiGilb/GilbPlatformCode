// Every file in content/ is a page. Adding a file is the only step.
import type { ComponentType } from 'react'
import tokens from '../design-tokens.json'
import { locales } from '../site.config'
import { buildSite } from '../scripts/lib/model.mjs'
import { words } from './words'

export interface Frontmatter {
  title?: string
  description?: string
  image?: string
  imageAlt?: string
  noindex?: boolean
  order?: number
  /** Posts (content/blog/) also have these. */
  date?: string
  updated?: string
  author?: string
  tags?: string[]
  draft?: boolean
}

export type Content = ComponentType<{ components?: Record<string, unknown> }>

export interface Alternate {
  lang: string
  route: string
}

interface Base {
  lang: string
  route: string
  /** The address without the language: the same in two languages means the same page. */
  key: string
  meta: Frontmatter & { title?: string }
  alternates: Alternate[]
}

export interface Tag {
  slug: string
  name: string
}

export interface PlainPage extends Base {
  kind: 'page'
  file: string
  Content: Content
}

export interface Post extends Base {
  kind: 'post'
  file: string
  Content: Content
  date: string
  updated?: string
  /** Reading time. */
  minutes: number
  tags: Tag[]
  newer?: Post
  older?: Post
}

export interface ListPage extends Base {
  kind: 'list'
  pageNo: number
  pageCount: number
  posts: Post[]
  /** The words of content/blog/index.md. */
  intro?: Content
}

export interface TagPage extends Base {
  kind: 'tag'
  tag: Tag
  posts: Post[]
}

export type Page = PlainPage | Post | ListPage | TagPage

type Module = { default: Content; frontmatter?: Frontmatter; readingMinutes?: number }

const modules = import.meta.glob<Module>(['../content/**/*.{md,mdx}', '!../content/**/_*', '!../content/**/_*/**'], { eager: true })

export const site: { pages: Page[]; byRoute: Map<string, Page>; posts: Record<string, Post[]>; locales: string[]; main: string } = buildSite({
  files: Object.entries(modules).map(([path, module]) => ({ file: path.replace('../content/', ''), meta: module.frontmatter ?? {}, Content: module.default, minutes: module.readingMinutes ?? 1 })),
  locales,
  words,
  siteName: tokens.brand.identity.siteName,
  drafts: import.meta.env.DEV,
})

export const pages = site.pages

export function findPage(pathname: string): Page | undefined {
  return site.byRoute.get(decodeURI(pathname).replace(/\/*$/, '/'))
}

/** The language of an address, also for one with no page. */
export function langOf(pathname: string): string {
  const first = pathname.split('/')[1] ?? ''
  return first !== site.main && site.locales.includes(first) ? first : site.main
}
