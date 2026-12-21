// Slug + filename helpers.

const MAX_SLUG_TAIL = 80

export function kebabize(s: string): string {
  return s
    .toLowerCase()
    .normalize('NFKD')
    .replace(/\p{M}/gu, '') // strip combining marks (diacritics)
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, MAX_SLUG_TAIL)
    .replace(/-+$/g, '')
}

export function dateFromCapturedAt(capturedAt: string): string {
  // Trust validator that this is ISO 8601 — pull the YYYY-MM-DD prefix.
  return capturedAt.slice(0, 10)
}

export function buildSlug(title: string, capturedAt: string): string {
  return `${dateFromCapturedAt(capturedAt)}-${kebabize(title)}`
}
