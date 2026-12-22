// Reads content/ and words/ from disk, for the build scripts. The rules are in model.mjs.
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { parse } from 'yaml'
import { readTokens } from './env.mjs'
import { buildSite } from './model.mjs'

export function frontmatter(text, file) {
  const match = /^\uFEFF?---\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/.exec(text)
  if (!match) return { meta: {}, body: text }
  try {
    return { meta: parse(match[1]) ?? {}, body: text.slice(match[0].length) }
  } catch (error) {
    throw new Error(`${file}: the frontmatter cannot be read. ${error.message}`)
  }
}

export function readContent(root) {
  const dir = join(root, 'content')
  if (!existsSync(dir)) return []
  return readdirSync(dir, { recursive: true })
    .map((f) => String(f).replaceAll('\\', '/'))
    .filter((f) => /\.mdx?$/.test(f) && !f.split('/').some((part) => part.startsWith('_')))
    .sort()
    .map((file) => ({ file, ...frontmatter(readFileSync(join(dir, file), 'utf8'), `content/${file}`) }))
}

export function readWords(root) {
  const dir = join(root, 'words')
  if (!existsSync(dir)) return {}
  return Object.fromEntries(readdirSync(dir).filter((f) => f.endsWith('.json')).map((f) => [f.slice(0, -5), JSON.parse(readFileSync(join(dir, f), 'utf8'))]))
}

export const readConfig = (root) => import(/* @vite-ignore */ pathToFileURL(join(root, 'site.config.ts')).href)

/** @param {string} root @param {{ locales: string[], drafts?: boolean }} options */
export function loadSite(root, { locales, drafts = false }) {
  const siteName = readTokens(root).brand.identity.siteName
  return { ...buildSite({ files: readContent(root), locales, words: readWords(root), siteName, drafts }), words: readWords(root) }
}
