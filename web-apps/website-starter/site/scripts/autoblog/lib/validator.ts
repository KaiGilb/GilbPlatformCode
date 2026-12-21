// DialogueValidator — schema + bounds check on the input JSON.
// Pure function; throws ValidationError with a structured message on failure.

import type { Dialogue, Locale, TurnRole } from './types.ts'

const ALLOWED_LOCALES: readonly Locale[] = ['en', 'es', 'it', 'fr']
const ALLOWED_ROLES: readonly TurnRole[] = ['user', 'assistant']
const MIN_TURNS = 2
const MAX_TURNS = 50
const MAX_TEXT_LEN = 4000

export class ValidationError extends Error {
  public readonly code: string
  constructor(code: string, message: string) {
    super(message)
    this.name = 'ValidationError'
    this.code = code
  }
}

function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

function requireString(obj: Record<string, unknown>, field: string): string {
  const v = obj[field]
  if (typeof v !== 'string' || v.length === 0) {
    throw new ValidationError('E_FIELD_MISSING', `Field "${field}" must be a non-empty string`)
  }
  return v
}

function isIso8601(s: string): boolean {
  // YYYY-MM-DDTHH:MM:SS[Z|±HH:MM]; allow milliseconds too.
  return /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$/.test(s)
}

export function validateDialogue(raw: unknown): Dialogue {
  if (!isObject(raw)) {
    throw new ValidationError('E_NOT_OBJECT', 'Dialogue must be a JSON object')
  }

  const id = requireString(raw, 'id')
  const capturedAt = requireString(raw, 'captured_at')
  if (!isIso8601(capturedAt)) {
    throw new ValidationError(
      'E_BAD_DATE',
      `Field "captured_at" must be ISO 8601 (YYYY-MM-DDTHH:MM:SSZ); got "${capturedAt}"`,
    )
  }

  const localeRaw = requireString(raw, 'user_locale')
  if (!ALLOWED_LOCALES.includes(localeRaw as Locale)) {
    throw new ValidationError(
      'E_BAD_LOCALE',
      `Field "user_locale" must be one of ${ALLOWED_LOCALES.join('|')}; got "${localeRaw}"`,
    )
  }
  const userLocale = localeRaw as Locale

  const topicHintRaw = raw.topic_hint
  let topicHint: string | undefined
  if (topicHintRaw !== undefined) {
    if (typeof topicHintRaw !== 'string') {
      throw new ValidationError('E_BAD_TOPIC_HINT', 'Field "topic_hint" must be a string when present')
    }
    topicHint = topicHintRaw
  }

  const turnsRaw = raw.turns
  if (!Array.isArray(turnsRaw)) {
    throw new ValidationError('E_TURNS_NOT_ARRAY', 'Field "turns" must be an array')
  }
  if (turnsRaw.length < MIN_TURNS) {
    throw new ValidationError(
      'E_TURNS_TOO_FEW',
      `Field "turns" must have at least ${MIN_TURNS} entries; got ${turnsRaw.length}`,
    )
  }
  if (turnsRaw.length > MAX_TURNS) {
    throw new ValidationError(
      'E_TURNS_TOO_MANY',
      `Field "turns" must have at most ${MAX_TURNS} entries; got ${turnsRaw.length}`,
    )
  }

  const turns = turnsRaw.map((t, i) => {
    if (!isObject(t)) {
      throw new ValidationError('E_TURN_NOT_OBJECT', `turns[${i}] must be an object`)
    }
    const roleRaw = t.role
    if (typeof roleRaw !== 'string' || !ALLOWED_ROLES.includes(roleRaw as TurnRole)) {
      throw new ValidationError(
        'E_TURN_BAD_ROLE',
        `turns[${i}].role must be one of ${ALLOWED_ROLES.join('|')}; got "${String(roleRaw)}"`,
      )
    }
    const textRaw = t.text
    if (typeof textRaw !== 'string' || textRaw.length === 0) {
      throw new ValidationError(
        'E_TURN_BAD_TEXT',
        `turns[${i}].text must be a non-empty string`,
      )
    }
    if (textRaw.length > MAX_TEXT_LEN) {
      throw new ValidationError(
        'E_TURN_TEXT_TOO_LONG',
        `turns[${i}].text exceeds ${MAX_TEXT_LEN} chars (got ${textRaw.length})`,
      )
    }
    return { role: roleRaw as TurnRole, text: textRaw }
  })

  return {
    id,
    captured_at: capturedAt,
    user_locale: userLocale,
    topic_hint: topicHint,
    turns,
  }
}
