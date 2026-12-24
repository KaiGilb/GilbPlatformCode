import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { onRequestPost } from '../functions/api/contact'
import { requiredFields } from '../site.config'
import { type FormHandlerEnv, handleContact } from '../workers/form-handler'

// The mail is drawn from the brand file: the tests bring their own, so your site's name does not matter.
vi.mock('../design-tokens.json', async () => ({ default: (await import('./fixtures/tokens')).fixtureTokens }))

const env: FormHandlerEnv = { TURNSTILE_SECRET_KEY: 's', RESEND_API_KEY: 'k', CONTACT_TO_EMAIL: 'to@site.test', CONTACT_FROM_EMAIL: 'from@site.test' }
let human = true
let mailOk = true
const fetchMock = vi.fn(async (url: string | URL | Request, _init?: RequestInit) =>
  String(url).includes('siteverify') ? new Response(JSON.stringify({ success: human })) : new Response('{}', { status: mailOk ? 200 : 500 }),
)
// The tests set what is required themselves; site.config.ts may say otherwise.
const configured = { ...requiredFields }
beforeEach(() => {
  requiredFields.name = true
  requiredFields.message = true
  human = true
  mailOk = true
  fetchMock.mockClear()
  vi.stubGlobal('fetch', fetchMock)
})
afterEach(() => {
  Object.assign(requiredFields, configured)
  vi.unstubAllGlobals()
})

const fields = { name: 'Ada', email: 'ada@site.test', message: 'Hello' }
const jsonPost = (body: unknown) =>
  new Request('https://site.test/api/contact', { method: 'POST', headers: { 'content-type': 'application/json' }, body: typeof body === 'string' ? body : JSON.stringify(body) })
const formPost = (values: Record<string, string>, multipart = false) => {
  const body = multipart ? new FormData() : new URLSearchParams()
  for (const [k, v] of Object.entries(values)) body.append(k, v)
  return new Request('https://site.test/api/contact?next=https://evil.test', { method: 'POST', body })
}
const formFields = { ...fields, 'cf-turnstile-response': 't' }
const sentMail = () => JSON.parse(String(fetchMock.mock.calls.find((c) => String(c[0]).includes('resend'))![1]!.body))

describe('JSON', () => {
  const answer = async (body: unknown) => {
    const res = await handleContact(jsonPost(body), env)
    return [res.status, await res.json()]
  }
  it('sends', async () => expect(await answer({ ...fields, turnstileToken: 't' })).toEqual([200, { ok: true }]))
  it('refuses as before', async () => {
    expect(await answer('{')).toEqual([400, { error: 'Invalid JSON' }])
    expect(await answer({ name: 'x' })).toEqual([422, { error: 'Missing fields' }])
    expect(await answer({ ...fields, email: 'no', turnstileToken: 't' })).toEqual([422, { error: 'Invalid email' }])
    expect(await answer(fields)).toEqual([422, { error: 'Missing Turnstile token' }])
    human = false
    expect(await answer({ ...fields, turnstileToken: 't' })).toEqual([403, { error: 'Bot check failed' }])
    human = true
    mailOk = false
    expect(await answer({ ...fields, turnstileToken: 't' })).toEqual([502, { error: 'Send failed' }])
  })
  it('needs no name or message only when the site says so, and always an email', async () => {
    expect(await answer({ email: 'a@site.test', turnstileToken: 't' })).toEqual([422, { error: 'Missing fields' }])
    expect(await answer({ name: 'a', message: 'b', turnstileToken: 't' })).toEqual([422, { error: 'Missing fields' }])
    requiredFields.name = false
    requiredFields.message = false
    expect(await answer({ email: 'a@site.test', turnstileToken: 't' })).toEqual([200, { ok: true }])
    expect(sentMail().subject).toBe('Website contact form: a@site.test')
  })
  it('puts the company in the mail when filled', async () => {
    await answer({ ...fields, company: 'Ada & Co', turnstileToken: 't' })
    expect(sentMail().html).toContain('Ada &amp; Co')
    expect(sentMail().text).toContain('Company: Ada & Co')
    fetchMock.mockClear()
    await answer({ ...fields, turnstileToken: 't' })
    expect(sentMail().html).not.toContain('Company')
  })
  it('is closed without a Turnstile secret', async () => {
    const res = await handleContact(jsonPost(fields), { ...env, TURNSTILE_SECRET_KEY: undefined })
    expect([res.status, await res.json()]).toEqual([503, { error: 'Bot check not set up' }])
    expect(fetchMock).not.toHaveBeenCalled()
  })
  it('sends without a token only when the owner switched the bot check off', async () => {
    const open = { ...env, TURNSTILE_SECRET_KEY: undefined, CONTACT_BOT_CHECK: 'off' }
    expect((await handleContact(jsonPost(fields), open)).status).toBe(200)
    expect(fetchMock.mock.calls.every((c) => String(c[0]).includes('resend'))).toBe(true)
  })
  it('keeps requiring a token when a secret is set, whatever the switch says', async () => {
    expect((await handleContact(jsonPost(fields), { ...env, CONTACT_BOT_CHECK: 'off' })).status).toBe(422)
  })
  it('refuses other methods', async () => {
    expect((await handleContact(new Request('https://site.test/api/contact'), env)).status).toBe(405)
  })
  it('sends nothing when the hidden field is filled', async () => {
    expect(await answer({ ...fields, website: 'spam' })).toEqual([200, { ok: true }])
    expect(fetchMock).not.toHaveBeenCalled()
  })
})

describe('plain form post', () => {
  const where = async (request: Request) => {
    const res = await onRequestPost({ request, env })
    return [res.status, res.headers.get('location')]
  }
  it.each([false, true])('goes to the sent page (multipart: %s)', async (multipart) => {
    expect(await where(formPost(formFields, multipart))).toEqual([303, '/contact/sent/'])
    expect(sentMail().reply_to).toBe('ada@site.test')
  })
  it('goes to the failed page on every failure', async () => {
    const failed = [303, '/contact/failed/']
    expect(await where(formPost(fields))).toEqual(failed)
    expect(await where(formPost({ ...formFields, email: 'no' }))).toEqual(failed)
    human = false
    expect(await where(formPost(formFields))).toEqual(failed)
    human = true
    mailOk = false
    expect(await where(formPost(formFields))).toEqual(failed)
    fetchMock.mockRejectedValueOnce(new Error('network'))
    expect(await where(formPost(formFields))).toEqual(failed)
    const bad = new Request('https://site.test/api/contact', { method: 'POST', headers: { 'content-type': 'multipart/form-data' }, body: 'x' })
    expect(await where(bad)).toEqual(failed)
  })
  it('is closed without a Turnstile secret, and open only when switched off', async () => {
    const closed = await onRequestPost({ request: formPost(fields), env: { ...env, TURNSTILE_SECRET_KEY: undefined } })
    expect(closed.headers.get('location')).toBe('/contact/failed/')
    expect(fetchMock).not.toHaveBeenCalled()
    const open = await onRequestPost({ request: formPost({ ...fields, company: 'C' }), env: { ...env, TURNSTILE_SECRET_KEY: undefined, CONTACT_BOT_CHECK: 'off' } })
    expect(open.headers.get('location')).toBe('/contact/sent/')
    expect(sentMail().text).toContain('Company: C')
  })
  it('answers a filled hidden field as sent and sends nothing', async () => {
    expect(await where(formPost({ ...formFields, website: 'spam' }))).toEqual([303, '/contact/sent/'])
    expect(fetchMock).not.toHaveBeenCalled()
  })
  it('escapes what the visitor typed and keeps the subject on one line', async () => {
    await where(formPost({ ...formFields, name: 'A\r\nBcc: x@site.test <b>"', message: `<script>'&` }))
    const mail = sentMail()
    expect(mail.subject).not.toMatch(/[\r\n]/)
    expect(mail.html).not.toContain('<script>')
    expect(mail.html).not.toContain('<b>')
    expect(mail.html).toContain('&lt;script&gt;&#39;&amp;')
    expect(mail.html).toContain('&lt;b&gt;&quot;')
  })
})
