// Orchestration — pure-ish: takes IO via the deps argument so tests don't touch
// process.exit and can redirect stdout/stderr to capture buffers.

import { readFileSync, existsSync } from 'node:fs'
import { resolve, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { validateDialogue, ValidationError } from './validator.ts'
import { resolveProvider, type Provider } from './llm.ts'
import { isTransformError, type TransformInput, type LlmClient } from './types.ts'
import { evaluateQuality } from './quality-gate.ts'
import { writeDraft } from './md-writer.ts'
import { loadVoiceSamples } from './voice-loader.ts'
import { loadExistingPostExcerpts } from './excerpts.ts'

const __filename = fileURLToPath(import.meta.url)
const __dirname = dirname(__filename)

const SCRIPTS_AUTOBLOG_DIR = resolve(__dirname, '..')
const REPO_ROOT = resolve(SCRIPTS_AUTOBLOG_DIR, '..', '..')

export const PATHS = {
  fixtureDir: resolve(SCRIPTS_AUTOBLOG_DIR, 'fixtures'),
  seoRefsDir: resolve(REPO_ROOT, 'seo-references'),
  blogDir: resolve(REPO_ROOT, 'content', 'blog'),
  draftDir: resolve(REPO_ROOT, 'content', 'blog', 'draft'),
}

export interface ParsedArgs {
  inputPath: string | null
  provider: Provider | null
  dryRun: boolean
  validateOnly: boolean
  help: boolean
}

export function parseArgs(argv: string[]): ParsedArgs {
  const out: ParsedArgs = {
    inputPath: null,
    provider: null,
    dryRun: false,
    validateOnly: false,
    help: false,
  }
  for (const a of argv) {
    if (a === '--help' || a === '-h') out.help = true
    else if (a === '--dry-run') out.dryRun = true
    else if (a === '--validate-fixture') out.validateOnly = true
    else if (a.startsWith('--provider=')) {
      const v = a.slice('--provider='.length)
      if (v !== 'mock' && v !== 'anthropic') {
        throw new Error(`Unknown provider: ${v}`)
      }
      out.provider = v
    } else if (!a.startsWith('--')) {
      out.inputPath = a
    } else {
      throw new Error(`Unknown flag: ${a}`)
    }
  }
  return out
}

export function usage(): string {
  return [
    'Usage: npm run blog:new <dialogue.json> [flags]',
    '',
    'Flags:',
    '  --provider=mock|anthropic         Override provider (default: anthropic if ANTHROPIC_API_KEY set, else mock)',
    '  --dry-run                          Run pipeline incl. LLM but do not write the .md',
    '  --validate-fixture                 Validate input JSON only; no LLM call',
    '  -h, --help                         Show this message',
  ].join('\n')
}

export interface PipelineDeps {
  cwd: string
  env: NodeJS.ProcessEnv
  stdout: { write: (s: string) => unknown }
  stderr: { write: (s: string) => unknown }
  // Test seam: inject paths + (optional) LLM client.
  pathsOverride?: Partial<typeof PATHS>
  llmOverride?: LlmClient
}

export async function runPipeline(argv: string[], deps: PipelineDeps): Promise<number> {
  let args: ParsedArgs
  try {
    args = parseArgs(argv)
  } catch (e) {
    deps.stderr.write(`${(e as Error).message}\n\n${usage()}\n`)
    return 1
  }
  if (args.help) {
    deps.stdout.write(`${usage()}\n`)
    return 0
  }
  if (args.inputPath === null) {
    deps.stderr.write(`Missing dialogue.json path.\n\n${usage()}\n`)
    return 1
  }

  const paths = { ...PATHS, ...(deps.pathsOverride ?? {}) }

  const inputAbs = resolve(deps.cwd, args.inputPath)
  if (!existsSync(inputAbs)) {
    deps.stderr.write(`Input file not found: ${inputAbs}\n`)
    return 1
  }

  // 1. Read + validate
  let raw: unknown
  try {
    raw = JSON.parse(readFileSync(inputAbs, 'utf-8'))
  } catch (e) {
    deps.stderr.write(`Invalid JSON in ${inputAbs}: ${(e as Error).message}\n`)
    return 2
  }

  let dialogue
  try {
    dialogue = validateDialogue(raw)
  } catch (e) {
    if (e instanceof ValidationError) {
      deps.stderr.write(`[${e.code}] ${e.message}\n`)
      return 2
    }
    throw e
  }

  if (args.validateOnly) {
    deps.stdout.write(
      `Dialogue validated: id=${dialogue.id}, turns=${dialogue.turns.length}, locale=${dialogue.user_locale}\n`,
    )
    return 0
  }

  // 2. Resolve provider + LLM transform
  let provider: Provider
  let client: LlmClient
  if (deps.llmOverride) {
    provider = 'mock'
    client = deps.llmOverride
  } else {
    const resolved = resolveProvider({
      explicit: args.provider ?? undefined,
      fixtureDir: paths.fixtureDir,
      env: deps.env,
    })
    provider = resolved.provider
    client = resolved.client
  }
  deps.stderr.write(`[autoblog] provider=${provider}\n`)

  const voiceSamples = loadVoiceSamples(paths.seoRefsDir)
  const excerpts = loadExistingPostExcerpts(paths.blogDir)
  const input: TransformInput = {
    dialogue,
    voice_samples: voiceSamples,
    existing_post_excerpts: excerpts,
  }

  let llmResult
  try {
    llmResult = await client.transform(input)
  } catch (e) {
    deps.stderr.write(`LLM transform failed: ${(e as Error).message}\n`)
    return 4
  }

  if (isTransformError(llmResult)) {
    deps.stderr.write(`LLM refused: [${llmResult.error}] ${llmResult.reason}\n`)
    return 3
  }

  // 3. Quality gate
  const quality = evaluateQuality(llmResult, { blogDir: paths.blogDir })
  if (!quality.passed) {
    const reasonLines = quality.reasons.map((r) => `  - [${r.code}] ${r.message}`).join('\n')
    const warnLines = quality.warnings.length
      ? '\nWarnings:\n' + quality.warnings.map((w) => `  - [${w.code}] ${w.message}`).join('\n')
      : ''
    deps.stderr.write(
      `QualityGate REJECTED:\n${reasonLines}${warnLines}\n(LLM cost already spent — see notes_for_human on next attempt.)\n`,
    )
    return 3
  }

  // 4. Write (or skip on --dry-run)
  if (args.dryRun) {
    deps.stdout.write(
      `[autoblog] dry-run OK. Title: "${llmResult.title}" (${llmResult.title.length} chars)\n` +
      `Description: "${llmResult.description}" (${llmResult.description.length} chars)\n` +
      `Body words: ${llmResult.body_md.trim().split(/\s+/).length}\n` +
      `Tags: ${llmResult.suggested_tags.join(', ')}\n` +
      `Voice match: ${llmResult.voice_match_score}\n` +
      (quality.warnings.length ? `Warnings: ${quality.warnings.map((w) => w.code).join(', ')}\n` : ''),
    )
    return 0
  }

  const { path, slug } = writeDraft(llmResult, dialogue, quality, { outputDir: paths.draftDir })
  deps.stdout.write(
    `[autoblog] wrote draft: ${path}\n` +
    `  slug:  ${slug}\n` +
    `  title: ${llmResult.title}\n` +
    (quality.warnings.length ? `  warnings: ${quality.warnings.map((w) => w.code).join(', ')}\n` : ''),
  )
  return 0
}
