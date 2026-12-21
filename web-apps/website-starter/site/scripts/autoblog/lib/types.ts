// Shared type definitions for the AutoBlog pipeline.
// Single source of truth — every stage imports from here.

export type Locale = 'en' | 'es' | 'it' | 'fr'
export type TurnRole = 'user' | 'assistant'

export interface DialogueTurn {
  role: TurnRole
  text: string
}

export interface Dialogue {
  id: string
  captured_at: string // ISO 8601
  user_locale: Locale
  topic_hint?: string
  turns: DialogueTurn[]
}

export interface VoiceSamples {
  voice: string
  stats: string
  stories: string
  opinions: string
  humor: string
}

export interface TransformInput {
  dialogue: Dialogue
  voice_samples: VoiceSamples
  existing_post_excerpts: string[] // small excerpts for tone reference
}

export interface TransformOutput {
  title: string
  description: string
  body_md: string
  suggested_tags: string[]
  hero_alt: string
  voice_match_score: number
  notes_for_human: string
}

// Either a successful TransformOutput or an LLM-side refusal (thin content, safety, etc).
export interface TransformError {
  error: string
  reason: string
}

export type TransformResult = TransformOutput | TransformError

export function isTransformError(r: TransformResult): r is TransformError {
  return typeof (r as TransformError).error === 'string'
}

export interface LlmClient {
  transform(input: TransformInput): Promise<TransformResult>
}

export interface QualityWarning {
  code: string
  message: string
}

export interface QualityReason {
  code: string
  message: string
}

export interface QualityResult {
  passed: boolean
  reasons: QualityReason[] // empty if passed
  warnings: QualityWarning[]
}
