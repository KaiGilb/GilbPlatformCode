// LlmClient abstraction + two impls: Anthropic, Mock.
// The Anthropic impl dynamic-imports its SDK so the dep is not required to merely
// import this module — but @anthropic-ai/sdk MUST be declared in package.json
// dependencies (enforced by scripts/check-dynamic-imports.mjs — F18 guard).

import { readFileSync, existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import type {
  LlmClient,
  TransformInput,
  TransformResult,
  TransformOutput,
} from './types.ts'
import { isTransformError } from './types.ts'

const __filename = fileURLToPath(import.meta.url)
const __dirname = dirname(__filename)

export type Provider = 'mock' | 'anthropic'

// F18 — model-id pinning. Vendor model aliases (the `*-latest` sentinels) DRIFT:
// the previous default `claude-3-5-sonnet-latest` started returning 404 once the
// alias moved. Default to a VERSIONED id, never an alias. Override per fork via
// AUTOBLOG_MODEL. The default below MUST be verified current against the
// operating-environment registry before the first real-LLM run.
const DEFAULT_ANTHROPIC_MODEL = process.env.AUTOBLOG_MODEL ?? 'claude-sonnet-4-5'

function loadSystemPrompt(): string {
  const path = join(__dirname, '..', 'prompts', 'dialogue-to-post.md')
  return readFileSync(path, 'utf-8')
}

function renderUserMessage(input: TransformInput): string {
  const turns = input.dialogue.turns
    .map((t, i) => `[${i}] ${t.role.toUpperCase()}: ${t.text}`)
    .join('\n\n')
  const refs = [
    input.voice_samples.voice && `## voice\n${input.voice_samples.voice}`,
    input.voice_samples.stats && `## stats\n${input.voice_samples.stats}`,
    input.voice_samples.stories && `## stories\n${input.voice_samples.stories}`,
    input.voice_samples.opinions && `## opinions\n${input.voice_samples.opinions}`,
    input.voice_samples.humor && `## humor\n${input.voice_samples.humor}`,
  ]
    .filter(Boolean)
    .join('\n\n')
  const excerpts = input.existing_post_excerpts.length > 0
    ? input.existing_post_excerpts.map((e, i) => `### Existing post ${i + 1}\n${e}`).join('\n\n')
    : '(none)'
  return [
    `# Dialogue (id: ${input.dialogue.id}, locale: ${input.dialogue.user_locale})`,
    input.dialogue.topic_hint ? `Topic hint: ${input.dialogue.topic_hint}` : '',
    '',
    '## Turns',
    turns,
    '',
    '## Voice references',
    refs || '(none provided — use the existing-post excerpts and the default voice rules in the system prompt)',
    '',
    '## Existing-post excerpts (tone reference only — do not copy)',
    excerpts,
  ]
    .filter((l) => l !== '')
    .join('\n')
}

function parseTransformResult(raw: string): TransformResult {
  // Defensive: strip leading/trailing whitespace + possible code fence.
  let s = raw.trim()
  if (s.startsWith('```')) {
    const firstNl = s.indexOf('\n')
    s = s.slice(firstNl + 1)
    const endFence = s.lastIndexOf('```')
    if (endFence !== -1) s = s.slice(0, endFence).trim()
  }
  const parsed = JSON.parse(s) as unknown
  if (typeof parsed !== 'object' || parsed === null) {
    throw new Error('LLM returned non-object JSON')
  }
  const obj = parsed as Record<string, unknown>
  if (typeof obj.error === 'string') {
    return {
      error: obj.error,
      reason: typeof obj.reason === 'string' ? obj.reason : '(no reason given)',
    }
  }
  // Validate the success shape.
  const requireField = <T>(name: string, check: (v: unknown) => v is T): T => {
    const v = obj[name]
    if (!check(v)) throw new Error(`LLM output missing/invalid field: ${name}`)
    return v
  }
  const isStr = (v: unknown): v is string => typeof v === 'string'
  const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)
  const isStrArr = (v: unknown): v is string[] =>
    Array.isArray(v) && v.every((x) => typeof x === 'string')

  const out: TransformOutput = {
    title: requireField('title', isStr),
    description: requireField('description', isStr),
    body_md: requireField('body_md', isStr),
    suggested_tags: requireField('suggested_tags', isStrArr),
    hero_alt: requireField('hero_alt', isStr),
    voice_match_score: requireField('voice_match_score', isNum),
    notes_for_human: requireField('notes_for_human', isStr),
  }
  return out
}

// ---- MockClient ----------------------------------------------------------

export class MockClient implements LlmClient {
  private readonly fixtureDir: string

  constructor(fixtureDir: string) {
    this.fixtureDir = fixtureDir
  }

  // Keyed off dialogue.id so a fixture can target a "bad" mock output for negative tests.
  // Mapping (deliberately hard-coded — fixtures own this):
  //   id == "forbidden-test-001" → expected-mock-bad-output.json
  //   otherwise                  → expected-mock-output.json
  // eslint-disable-next-line @typescript-eslint/require-await
  async transform(input: TransformInput): Promise<TransformResult> {
    const file = input.dialogue.id === 'forbidden-test-001'
      ? 'expected-mock-bad-output.json'
      : 'expected-mock-output.json'
    const path = join(this.fixtureDir, file)
    if (!existsSync(path)) {
      throw new Error(`MockClient: fixture not found at ${path}`)
    }
    const raw = readFileSync(path, 'utf-8')
    return parseTransformResult(raw)
  }
}

// ---- AnthropicClient -----------------------------------------------------

export class AnthropicClient implements LlmClient {
  private readonly apiKey: string
  private readonly model: string

  constructor(apiKey: string, model = DEFAULT_ANTHROPIC_MODEL) {
    this.apiKey = apiKey
    this.model = model
  }

  async transform(input: TransformInput): Promise<TransformResult> {
    const { default: Anthropic } = await import('@anthropic-ai/sdk')
    const client = new Anthropic({ apiKey: this.apiKey })
    const systemPrompt = loadSystemPrompt()
    const userMsg = renderUserMessage(input)
    const resp = await client.messages.create({
      model: this.model,
      max_tokens: 4096,
      system: systemPrompt,
      messages: [{ role: 'user', content: userMsg }],
    })
    const text = resp.content
      .map((b: { type: string; text?: string }) => (b.type === 'text' ? (b.text ?? '') : ''))
      .join('')
    return parseTransformResult(text)
  }
}

// ---- Factory -------------------------------------------------------------

export interface ResolveProviderOptions {
  explicit?: Provider
  fixtureDir: string
  env: NodeJS.ProcessEnv
}

export function resolveProvider(opts: ResolveProviderOptions): { provider: Provider; client: LlmClient } {
  // Explicit wins.
  if (opts.explicit === 'mock') {
    return { provider: 'mock', client: new MockClient(opts.fixtureDir) }
  }
  if (opts.explicit === 'anthropic') {
    const key = opts.env.ANTHROPIC_API_KEY
    if (!key) throw new Error('--provider=anthropic requires ANTHROPIC_API_KEY in env')
    return { provider: 'anthropic', client: new AnthropicClient(key) }
  }
  // Auto-detect: Anthropic key → anthropic; else mock.
  if (opts.env.ANTHROPIC_API_KEY) {
    return { provider: 'anthropic', client: new AnthropicClient(opts.env.ANTHROPIC_API_KEY) }
  }
  return { provider: 'mock', client: new MockClient(opts.fixtureDir) }
}

export { isTransformError }
