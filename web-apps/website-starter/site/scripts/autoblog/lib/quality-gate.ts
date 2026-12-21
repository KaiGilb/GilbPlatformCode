// QualityGate — pure-function checker run after LLMTransform, before MdWriter.
// Returns structured QualityResult; never throws.

import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs'
import { join, extname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { dirname } from 'node:path'
import type { TransformOutput, QualityResult, QualityReason, QualityWarning } from './types.ts'

const TITLE_MAX = 65
const DESC_MIN = 70
const DESC_MAX = 160
const BODY_MIN_WORDS = 250
const VOICE_MIN = 0.7
const LINE_WARN_LEN = 500
const JACCARD_MAX = 0.4

const __filename = fileURLToPath(import.meta.url)
const __dirname = dirname(__filename)

interface ForbiddenList {
  phrases: string[]
}

let forbiddenCache: string[] | null = null
function loadForbidden(): string[] {
  if (forbiddenCache !== null) return forbiddenCache
  const path = join(__dirname, 'forbidden.json')
  const raw = readFileSync(path, 'utf-8')
  const parsed = JSON.parse(raw) as ForbiddenList
  forbiddenCache = parsed.phrases.map((p) => p.toLowerCase())
  return forbiddenCache
}

function wordCount(text: string): number {
  const trimmed = text.trim()
  if (trimmed.length === 0) return 0
  return trimmed.split(/\s+/).length
}

function findForbidden(body: string): string[] {
  const lc = body.toLowerCase()
  return loadForbidden().filter((p) => lc.includes(p))
}

function nGrams(text: string, n: number): Set<string> {
  // Lowercase, strip markdown punctuation, collapse whitespace, tokenize.
  const cleaned = text
    .toLowerCase()
    .replace(/```[\s\S]*?```/g, ' ') // drop fenced code blocks
    .replace(/[#*_>`~\-\[\]()!]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  const tokens = cleaned.split(' ').filter((t) => t.length > 0)
  const grams = new Set<string>()
  for (let i = 0; i <= tokens.length - n; i++) {
    grams.add(tokens.slice(i, i + n).join(' '))
  }
  return grams
}

export function jaccard(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 && b.size === 0) return 0
  let intersection = 0
  for (const g of a) if (b.has(g)) intersection++
  const union = a.size + b.size - intersection
  if (union === 0) return 0
  return intersection / union
}

function stripFrontmatter(md: string): string {
  if (!md.startsWith('---')) return md
  const end = md.indexOf('\n---', 3)
  if (end === -1) return md
  return md.slice(end + 4)
}

interface UniquenessCheck {
  maxSimilarity: number
  worstFile: string | null
}

function checkUniqueness(bodyMd: string, blogDir: string): UniquenessCheck {
  if (!existsSync(blogDir)) return { maxSimilarity: 0, worstFile: null }
  const candidateGrams = nGrams(bodyMd, 3)
  let maxSim = 0
  let worst: string | null = null
  const entries = readdirSync(blogDir)
  for (const entry of entries) {
    if (entry.startsWith('_') || entry.startsWith('.')) continue
    const full = join(blogDir, entry)
    const st = statSync(full)
    // Skip subdirectories (notably draft/) — we only compare against published posts.
    if (st.isDirectory()) continue
    if (extname(entry) !== '.md') continue
    const raw = readFileSync(full, 'utf-8')
    const body = stripFrontmatter(raw)
    const sim = jaccard(candidateGrams, nGrams(body, 3))
    if (sim > maxSim) {
      maxSim = sim
      worst = entry
    }
  }
  return { maxSimilarity: maxSim, worstFile: worst }
}

export interface QualityGateOptions {
  blogDir: string // absolute path to content/blog/ (the published-posts directory)
  skipUniqueness?: boolean
}

export function evaluateQuality(out: TransformOutput, opts: QualityGateOptions): QualityResult {
  const reasons: QualityReason[] = []
  const warnings: QualityWarning[] = []

  // 1. title length + trailing-period rule
  if (out.title.length > TITLE_MAX) {
    reasons.push({
      code: 'Q_TITLE_TOO_LONG',
      message: `title is ${out.title.length} chars; max ${TITLE_MAX}`,
    })
  }
  if (out.title.endsWith('.')) {
    reasons.push({
      code: 'Q_TITLE_TRAILING_PERIOD',
      message: 'title must not end with a period (headline, not sentence)',
    })
  }

  // 2. description bounds
  if (out.description.length < DESC_MIN || out.description.length > DESC_MAX) {
    reasons.push({
      code: 'Q_DESC_BOUNDS',
      message: `description is ${out.description.length} chars; required ${DESC_MIN}-${DESC_MAX}`,
    })
  }

  // 3. body word count
  const wc = wordCount(out.body_md)
  if (wc < BODY_MIN_WORDS) {
    reasons.push({
      code: 'Q_BODY_TOO_SHORT',
      message: `body has ${wc} words; min ${BODY_MIN_WORDS} (thin-content guard)`,
    })
  }

  // 4. forbidden tokens
  const hits = findForbidden(out.body_md)
  if (hits.length > 0) {
    reasons.push({
      code: 'Q_FORBIDDEN_TOKEN',
      message: `body contains LLM-tell phrases: ${hits.join(', ')}`,
    })
  }

  // 5. uniqueness — 3-gram Jaccard against existing posts in content/blog/
  if (!opts.skipUniqueness) {
    const u = checkUniqueness(out.body_md, opts.blogDir)
    if (u.maxSimilarity > JACCARD_MAX) {
      reasons.push({
        code: 'Q_DUPLICATE',
        message: `body has Jaccard 3-gram similarity ${u.maxSimilarity.toFixed(3)} with ${u.worstFile}; max ${JACCARD_MAX}`,
      })
    }
  }

  // 6. voice match score
  if (out.voice_match_score < VOICE_MIN) {
    reasons.push({
      code: 'Q_VOICE_LOW',
      message: `voice_match_score is ${out.voice_match_score}; min ${VOICE_MIN}`,
    })
  }

  // 7. long-line soft warn
  const longLines = out.body_md.split('\n').filter((l) => l.length > LINE_WARN_LEN).length
  if (longLines > 0) {
    warnings.push({
      code: 'Q_LONG_LINE',
      message: `${longLines} line(s) exceed ${LINE_WARN_LEN} chars; possible LLM run-on`,
    })
  }

  return { passed: reasons.length === 0, reasons, warnings }
}
