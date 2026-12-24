import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { SITE } from './helpers'

const read = (file: string) => readFileSync(join(SITE, file), 'utf8')

describe('design guide', () => {
  const guide = read('docs/design/DESIGN-GUIDE.md')
  it('has its ten numbered steps', () => {
    expect(guide.match(/^## \d+\. /gm)?.map((s) => s.trim())).toEqual(Array.from({ length: 10 }, (_, i) => `## ${i + 1}.`))
  })
  it('is named in AGENTS.md', () => expect(read('AGENTS.md')).toContain('docs/design/DESIGN-GUIDE.md'))
  it('names only tools that are here', () => {
    const paths = [...guide.matchAll(/`([^`]+)`/g)].flatMap((m) => m[1]!.match(/\btools\/[\w./-]*\w/g) ?? [])
    expect(paths.length).toBeGreaterThan(0)
    for (const path of paths) expect(existsSync(join(SITE, path)), path).toBe(true)
  })
  it('AGENTS.md is short enough to be read: move your own notes to another file', () => expect(read('AGENTS.md').trimEnd().split('\n').length).toBeLessThanOrEqual(275))
})
