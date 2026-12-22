// The contact form: check the fields, check the Turnstile token, send the mail with Resend.
// JSON (the page's script) gets JSON answers. A plain form post (no script) is answered with a
// redirect to one of two fixed pages (or their copy in another language the site lists); no address
// is ever built from anything else the request says.
// Closed by default: without TURNSTILE_SECRET_KEY nothing is sent, unless CONTACT_BOT_CHECK=off.
import * as siteConfig from '../site.config'
import { requiredFields } from '../site.config'
import { renderContactEmail } from './brand-email'

export interface FormHandlerEnv {
  TURNSTILE_SECRET_KEY?: string
  /** "off": send without a Turnstile secret, with only the hidden field against programs. */
  CONTACT_BOT_CHECK?: string
  RESEND_API_KEY: string
  CONTACT_TO_EMAIL: string
  CONTACT_FROM_EMAIL: string
}

interface ContactPayload {
  name?: string
  email?: string
  message?: string
  company?: string
  turnstileToken?: string
  /** A field people do not see. Only programs fill it. */
  website?: string
}

export const SENT_PAGE = '/contact/sent/'
export const FAILED_PAGE = '/contact/failed/'

/**
 * The two answer pages for the form's `lang` field. Only a code that site.config.ts lists after the
 * first (the main language) changes the address, and the address is made from the list's own entry.
 * A site without `locales` has one language.
 */
// A copy of the module: a site.config.ts without `locales` then gives no build warning.
const listed = (): readonly (string | { code: string })[] | undefined => ({ ...siteConfig } as { locales?: readonly (string | { code: string })[] }).locales

export function answerPages(lang: string, locales = listed()) {
  const other = locales?.slice(1).map((locale) => (typeof locale === 'string' ? locale : locale.code)).find((code) => code === lang)
  const prefix = other ? `/${other}` : ''
  return { sent: `${prefix}${SENT_PAGE}`, failed: `${prefix}${FAILED_PAGE}` }
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
const seeOther = (location: string) => new Response(null, { status: 303, headers: { location } })

async function verifyTurnstile(token: string, secret: string, ip?: string): Promise<boolean> {
  const form = new FormData()
  form.append('secret', secret)
  form.append('response', token)
  if (ip) form.append('remoteip', ip)
  const res = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', { method: 'POST', body: form })
  const data = (await res.json()) as { success: boolean }
  return data.success === true
}

async function sendViaResend(env: FormHandlerEnv, p: ContactPayload): Promise<boolean> {
  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { authorization: `Bearer ${env.RESEND_API_KEY}`, 'content-type': 'application/json' },
    body: JSON.stringify({
      from: env.CONTACT_FROM_EMAIL,
      to: env.CONTACT_TO_EMAIL,
      reply_to: p.email,
      // No line breaks or other control characters in a subject.
      subject: `Website contact form: ${(p.name || p.email || '').replace(/[\u0000-\u001f\u007f\u2028\u2029]+/g, ' ')}`,
      html: renderContactEmail(p),
      text: `Name: ${p.name}\nEmail: ${p.email}\n${p.company ? `Company: ${p.company}\n` : ''}\n${p.message}`,
    }),
  })
  return res.ok
}

/** A field that was not sent, or is not text, counts as empty. */
const text = (value: unknown): string => (typeof value === 'string' ? value : '')

async function deliver(payload: ContactPayload, request: Request, env: FormHandlerEnv): Promise<Response> {
  // Answer a program as if all went well, and send nothing.
  if (payload.website) return json({ ok: true })
  const mail = {
    name: text(payload.name),
    email: text(payload.email),
    message: text(payload.message),
    company: text(payload.company),
  }
  if (!mail.email || (requiredFields.name && !mail.name) || (requiredFields.message && !mail.message)) {
    return json({ error: 'Missing fields' }, 422)
  }
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(mail.email)) return json({ error: 'Invalid email' }, 422)

  if (env.TURNSTILE_SECRET_KEY) {
    const token = text(payload.turnstileToken)
    if (!token) return json({ error: 'Missing Turnstile token' }, 422)
    const ip = request.headers.get('CF-Connecting-IP') ?? undefined
    const human = await verifyTurnstile(token, env.TURNSTILE_SECRET_KEY, ip)
    if (!human) return json({ error: 'Bot check failed' }, 403)
  } else if (env.CONTACT_BOT_CHECK !== 'off') {
    return json({ error: 'Bot check not set up' }, 503)
  }

  const sent = await sendViaResend(env, mail)
  if (!sent) return json({ error: 'Send failed' }, 502)

  return json({ ok: true })
}

async function handleForm(request: Request, env: FormHandlerEnv): Promise<Response> {
  let pages = answerPages('')
  try {
    const data = await request.formData()
    const field = (key: string) => {
      const value = data.get(key)
      return typeof value === 'string' ? value : ''
    }
    pages = answerPages(field('lang'))
    const answer = await deliver(
      {
        name: field('name'),
        email: field('email'),
        message: field('message'),
        company: field('company'),
        website: field('website'),
        turnstileToken: field('cf-turnstile-response'),
      },
      request,
      env,
    )
    return seeOther(answer.ok ? pages.sent : pages.failed)
  } catch {
    return seeOther(pages.failed)
  }
}

export async function handleContact(request: Request, env: FormHandlerEnv): Promise<Response> {
  if (request.method !== 'POST') return json({ error: 'Method not allowed' }, 405)

  const type = (request.headers.get('content-type') ?? '').split(';')[0]!.trim().toLowerCase()
  if (type === 'application/x-www-form-urlencoded' || type === 'multipart/form-data') return handleForm(request, env)

  let payload: ContactPayload
  try {
    payload = (await request.json()) as ContactPayload
  } catch {
    return json({ error: 'Invalid JSON' }, 400)
  }
  if (!payload || typeof payload !== 'object') return json({ error: 'Invalid JSON' }, 400)
  return deliver(payload, request, env)
}
