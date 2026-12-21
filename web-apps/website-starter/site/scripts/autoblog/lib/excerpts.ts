// Reads short excerpts from existing published posts in content/blog/ to give the LLM
// tone reference. Skips drafts/ subfolder, _dir.yml, hidden files.

import { readdirSync, readFileSync, statSync, existsSync } from 'node:fs'
import { join, extname } from 'node:path'

const EXCERPT_CHARS = 400
const MAX_EXCERPTS = 4

function stripFrontmatter(md: string): string {
  if (!md.startsWith('---')) return md
  const end = md.indexOf('\n---', 3)
  if (end === -1) return md
  return md.slice(end + 4).trimStart()
}

export function loadExistingPostExcerpts(blogDir: string): string[] {
  if (!existsSync(blogDir)) return []
  const out: string[] = []
  const entries = readdirSync(blogDir).sort()
  for (const entry of entries) {
    if (out.length >= MAX_EXCERPTS) break
    if (entry.startsWith('_') || entry.startsWith('.')) continue
    const full = join(blogDir, entry)
    const st = statSync(full)
    if (st.isDirectory()) continue
    if (extname(entry) !== '.md') continue
    const body = stripFrontmatter(readFileSync(full, 'utf-8'))
    out.push(body.slice(0, EXCERPT_CHARS))
  }
  return out
}
