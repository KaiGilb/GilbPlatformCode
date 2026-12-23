import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// site.config.ts of a site with three languages; the first is the main one.
vi.mock('../site.config', () => ({
  requiredFields: { name: true, message: true },
  locales: [{ code: 'en' }, { code: 'nb' }, { code: 'de' }],
}))

import { answerPages, type FormHandlerEnv, handleContact } from '../workers/form-handler'

const env: FormHandlerEnv = { CONTACT_BOT_CHECK: 'off', RESEND_API_KEY: 'k', CONTACT_TO_EMAIL: 'to@site.test', CONTACT_FROM_EMAIL: 'from@site.test' }
let mailOk = true
beforeEach(() => {
  mailOk = true
  vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: mailOk ? 200 : 500 })))
})
afterEach(() => vi.unstubAllGlobals())

const fields = { name: 'Ada', email: 'ada@site.test', message: 'Hello' }
const where = async (values: Record<string, string>, multipart = false) => {
  const body = multipart ? new FormData() : new URLSearchParams()
  for (const [k, v] of Object.entries(values)) body.append(k, v)
  const res = await handleContact(new Request('https://site.test/api/contact?lang=de', { method: 'POST', body }), env)
  return [res.status, res.headers.get('location')]
}

describe('the answer page follows a listed language', () => {
  it.each([false, true])('a listed other language (multipart: %s)', async (multipart) => {
    expect(await where({ ...fields, lang: 'nb' }, multipart)).toEqual([303, '/nb/contact/sent/'])
    mailOk = false
    expect(await where({ ...fields, lang: 'nb' }, multipart)).toEqual([303, '/nb/contact/failed/'])
  })
  it('keeps the language when a field is missing and when the hidden field is filled', async () => {
    expect(await where({ lang: 'de', email: 'a@site.test' })).toEqual([303, '/de/contact/failed/'])
    expect(await where({ ...fields, lang: 'de', website: 'spam' })).toEqual([303, '/de/contact/sent/'])
  })
  it.each(['', 'en', 'fr', 'NB', 'nb ', '/nb', '//evil.test', 'https://evil.test', '../nb', 'nb/..', '__proto__', 'length'])(
    'the main pages for %j',
    async (lang) => {
      expect(await where({ ...fields, lang })).toEqual([303, '/contact/sent/'])
    },
  )
  it('is one language without a list', () => {
    expect(answerPages('en', [])).toEqual({ sent: '/contact/sent/', failed: '/contact/failed/' })
    expect(answerPages('nb', [{ code: 'en' }])).toEqual({ sent: '/contact/sent/', failed: '/contact/failed/' })
  })
  it('takes the list as plain codes too', () => {
    expect(answerPages('nb', ['en', 'nb'])).toEqual({ sent: '/nb/contact/sent/', failed: '/nb/contact/failed/' })
    expect(answerPages('en', ['en', 'nb'])).toEqual({ sent: '/contact/sent/', failed: '/contact/failed/' })
  })
})
