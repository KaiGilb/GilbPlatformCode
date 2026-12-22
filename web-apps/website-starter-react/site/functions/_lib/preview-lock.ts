// The lock itself. This code only sees a request outside /api/ in a build made with PREVIEW_LOCK_BUILD=1
// (dist/_routes.json), so it fails closed: without a PREVIEW_PASSWORD of at least 12 characters every
// such request gets 503 and nothing of the site. /api/ then passes untouched, as in a normal build.
// With the password: the browser's own password box (HTTP Basic sign-in, no script, no cookie) and
// noindex on every answer. Any user name works. See docs/PUBLISH.md, part H.
// It does not count wrong guesses, so the password must be long.
export interface PreviewLockEnv {
  PREVIEW_PASSWORD?: string
}

const NOINDEX = 'noindex, nofollow'
export const MIN_PASSWORD = 12
// Plain names only: an address with %, dots or the like is never taken for the form's server part.
const API_PATH = /^\/api(\/[\w-]+)+\/?$/
const NOT_SET_BODY =
  '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="robots" content="noindex"><title>Locked</title></head>' +
  '<body><p>This preview is locked. Its password is not set yet.</p></body></html>\n'
const UNAUTHORIZED_BODY = 'Preview: sign in with the password you were given.\n'
const ROBOTS_BODY = 'User-agent: *\nDisallow: /\n'

async function sha256(text: string): Promise<Uint8Array> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))
  return new Uint8Array(digest)
}

// Constant time: both sides are hashed first, so the length of the password leaks nothing.
async function passwordMatches(given: string, expected: string): Promise<boolean> {
  const a = await sha256(given)
  const b = await sha256(expected)
  // both digests are 32 bytes
  let diff = 0
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i]
  return diff === 0
}

// Returns the password from a Basic header, or null when the header is missing or malformed.
function passwordFromHeader(header: string | null): string | null {
  if (!header) return null
  const match = /^Basic\s+(\S+)\s*$/i.exec(header)
  if (!match) return null
  try {
    const binary = atob(match[1])
    const bytes = Uint8Array.from(binary, (c) => c.charCodeAt(0))
    const decoded = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
    const colon = decoded.indexOf(':')
    if (colon < 0) return null
    return decoded.slice(colon + 1)
  } catch {
    return null
  }
}

function withNoindex(headers: Record<string, string>): Headers {
  const h = new Headers(headers)
  h.set('X-Robots-Tag', NOINDEX)
  return h
}

export async function previewLock(
  request: Request,
  env: PreviewLockEnv,
  next: () => Promise<Response>,
): Promise<Response> {
  const password = env.PREVIEW_PASSWORD ?? ''
  const url = new URL(request.url)
  if (password.length < MIN_PASSWORD) {
    if (API_PATH.test(url.pathname)) return next()
    return new Response(NOT_SET_BODY, {
      status: 503,
      headers: withNoindex({ 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' }),
    })
  }

  if ((request.method === 'GET' || request.method === 'HEAD') && url.pathname === '/robots.txt') {
    return new Response(ROBOTS_BODY, {
      status: 200,
      headers: withNoindex({ 'Content-Type': 'text/plain; charset=utf-8' }),
    })
  }

  const given = passwordFromHeader(request.headers.get('Authorization'))
  if (given === null || !(await passwordMatches(given, password))) {
    return new Response(UNAUTHORIZED_BODY, {
      status: 401,
      headers: withNoindex({
        'Content-Type': 'text/plain; charset=utf-8',
        'WWW-Authenticate': 'Basic realm="Preview", charset="UTF-8"',
        'Cache-Control': 'no-store',
      }),
    })
  }

  const res = await next()
  const out = new Response(res.body, res)
  out.headers.set('X-Robots-Tag', NOINDEX)
  out.headers.set('Cache-Control', 'private, no-store')
  return out
}
