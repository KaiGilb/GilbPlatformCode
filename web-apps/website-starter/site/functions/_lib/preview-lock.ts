// Preview lock logic for the Cloudflare Pages Functions middleware at functions/_middleware.ts.
// Flow: no PREVIEW_PASSWORD → pass through untouched; otherwise HTTP Basic auth + noindex on every response.
// PREVIEW_PASSWORD is set only in the Cloudflare Pages Preview environment, never in Production.

export interface PreviewLockEnv {
  PREVIEW_PASSWORD?: string
}

const NOINDEX = 'noindex, nofollow'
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
  const password = env.PREVIEW_PASSWORD
  if (!password) return next()

  const url = new URL(request.url)
  if (request.method === 'GET' && url.pathname === '/robots.txt') {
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
