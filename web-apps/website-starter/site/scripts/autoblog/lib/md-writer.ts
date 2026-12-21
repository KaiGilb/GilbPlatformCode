// MdWriter — turns a TransformOutput + Dialogue + QualityResult into a draft .md file.

import { writeFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import type { Dialogue, TransformOutput, QualityResult } from './types.ts'
import { buildSlug, dateFromCapturedAt } from './slug.ts'

// Author byline written into the draft frontmatter. Generic default for the
// starter; override per client fork via AUTOBLOG_AUTHOR (set in .env).
const AUTHOR = process.env.AUTOBLOG_AUTHOR ?? 'Site author'

function yamlString(s: string): string {
  // YAML-safe scalar — always double-quote, escape backslash and quote.
  return `"${s.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`
}

function yamlStringArray(items: string[]): string {
  if (items.length === 0) return '[]'
  return `[${items.map(yamlString).join(', ')}]`
}

function renderFrontmatter(
  out: TransformOutput,
  dialogue: Dialogue,
  quality: QualityResult,
): string {
  const date = dateFromCapturedAt(dialogue.captured_at)
  const warningCodes = quality.warnings.map((w) => w.code)
  return [
    '---',
    `title: ${yamlString(out.title)}`,
    `description: ${yamlString(out.description)}`,
    `date: ${date}`,
    `author: ${yamlString(AUTHOR)}`,
    `tags: ${yamlStringArray(out.suggested_tags)}`,
    'draft: true',
    `source_dialogue_id: ${yamlString(dialogue.id)}`,
    `voice_match_score: ${out.voice_match_score}`,
    `quality_warnings: ${yamlStringArray(warningCodes)}`,
    'ogImage: /og-card.png',
    '---',
    '',
  ].join('\n')
}

export interface WriteResult {
  path: string
  slug: string
}

export interface MdWriterOptions {
  outputDir: string // absolute path to where the draft will be written
}

export function writeDraft(
  out: TransformOutput,
  dialogue: Dialogue,
  quality: QualityResult,
  opts: MdWriterOptions,
): WriteResult {
  const slug = buildSlug(out.title, dialogue.captured_at)
  mkdirSync(opts.outputDir, { recursive: true })
  const path = join(opts.outputDir, `${slug}.md`)

  const body = out.body_md.endsWith('\n') ? out.body_md : `${out.body_md}\n`
  const notesBlock = [
    '',
    '---',
    '',
    '<!-- NOTES FOR HUMAN REVIEWER (delete before publish):',
    out.notes_for_human,
    '-->',
    '',
  ].join('\n')

  const content = renderFrontmatter(out, dialogue, quality) + body + notesBlock
  writeFileSync(path, content, 'utf-8')
  return { path, slug }
}
