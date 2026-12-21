// Loads voice samples from seo-references/. Treats missing/stub files as empty.

import { readFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import type { VoiceSamples } from './types.ts'

function readOrEmpty(path: string): string {
  if (!existsSync(path)) return ''
  const raw = readFileSync(path, 'utf-8')
  // Strip a leading "# heading" + blank line stub; if only that remains, treat as empty.
  const trimmed = raw.trim()
  if (trimmed.length === 0) return ''
  // If the only non-comment content is a single heading line, treat as empty.
  const nonComment = trimmed
    .split('\n')
    .filter((l) => !l.trim().startsWith('<!--') && !l.trim().endsWith('-->'))
    .join('\n')
    .trim()
  const lines = nonComment.split('\n').filter((l) => l.trim().length > 0)
  if (lines.length <= 1 && (lines[0] ?? '').startsWith('#')) return ''
  return raw
}

export function loadVoiceSamples(refsDir: string): VoiceSamples {
  return {
    voice: readOrEmpty(join(refsDir, 'voice.md')),
    stats: readOrEmpty(join(refsDir, 'stats.md')),
    stories: readOrEmpty(join(refsDir, 'stories.md')),
    opinions: readOrEmpty(join(refsDir, 'opinions.md')),
    humor: readOrEmpty(join(refsDir, 'humor.md')),
  }
}
