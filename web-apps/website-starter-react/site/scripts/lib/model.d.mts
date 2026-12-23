export const PER_PAGE: number
export function slugify(text: string): string
export function tagSlugs(names: string[]): Map<string, string>
export function checkDate(value: unknown, file: string, name: string): string
export function fill(text: string, values: Record<string, string | number>): string
export function prefixOf(lang: string, main: string): string
export function inLanguage(to: string, lang: string, main: string): string
export function buildSite(input: {
  files: { file: string; meta?: object; [more: string]: unknown }[]
  locales: string[]
  words: Record<string, unknown>
  siteName: string
  drafts?: boolean
}): any
export function readNext<T extends { route: string; tags: { slug: string }[] }>(post: T, all: T[]): T[]
export function buildMenu(input: {
  items: any[]
  cta?: { label: string; to?: string; href?: string }
  lang: string
  main: string
  pages: any[]
  hasPosts: boolean
}): any
export function menuPath(menu: any, path: string, home: string): string
