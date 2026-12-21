// Shared contact-form handler logic.
// Flow: validate payload → verify Cloudflare Turnstile token server-side → send via Resend.
// Used by the Cloudflare Pages Function at functions/api/contact.ts (route /api/contact).

import { renderContactEmail } from './brand-email'

export interface FormHandlerEnv {
  TURNSTILE_SECRET_KEY: string
  RESEND_API_KEY: string
  CONTACT_TO_EMAIL: string
  CONTACT_FROM_EMAIL: string
}

interface ContactPayload {
  name?: string
  email?: string
  message?: string
  turnstileToken?: string
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  })

async function verifyTurnstile(token: string, secret: string, ip?: string): Promise<boolean> {
  const form = new FormData()
  form.append('secret', secret)
  form.append('response', token)
  if (ip) form.append('remoteip', ip)
  const res = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
    method: 'POST',
    body: form,
  })
  const data = (await res.json()) as { success: boolean }
  return data.success === true
}

async function sendViaResend(env: FormHandlerEnv, p: ContactPayload): Promise<boolean> {
  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      authorization: `Bearer ${env.RESEND_API_KEY}`,
      'content-type': 'application/json',
    },
    body: JSON.stringify({
      from: env.CONTACT_FROM_EMAIL,
      to: env.CONTACT_TO_EMAIL,
      reply_to: p.email,
      subject: `Website contact form — ${p.name}`,
      // Brand-aligned HTML rendered from design-tokens.json (non-Tailwind token consumer);
      // plain-text kept as a fallback for clients that don't render HTML.
      html: renderContactEmail(p),
      text: `Name: ${p.name}\nEmail: ${p.email}\n\n${p.message}`,
    }),
  })
  return res.ok
}

export async function handleContact(request: Request, env: FormHandlerEnv): Promise<Response> {
  if (request.method !== 'POST') return json({ error: 'Method not allowed' }, 405)

  let payload: ContactPayload
  try {
    payload = (await request.json()) as ContactPayload
  } catch {
    return json({ error: 'Invalid JSON' }, 400)
  }

  const { name, email, message, turnstileToken } = payload
  if (!name || !email || !message) return json({ error: 'Missing fields' }, 422)
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return json({ error: 'Invalid email' }, 422)
  if (!turnstileToken) return json({ error: 'Missing Turnstile token' }, 422)

  const ip = request.headers.get('CF-Connecting-IP') ?? undefined
  const human = await verifyTurnstile(turnstileToken, env.TURNSTILE_SECRET_KEY, ip)
  if (!human) return json({ error: 'Bot check failed' }, 403)

  const sent = await sendViaResend(env, payload)
  if (!sent) return json({ error: 'Send failed' }, 502)

  return json({ ok: true })
}
