import assert from 'node:assert/strict'
import { test } from 'vitest'
import { onRequest } from '../functions/_middleware'
import { previewLock } from '../functions/_lib/preview-lock'

const basic = (user: string, pass: string) =>
  'Basic ' + Buffer.from(`${user}:${pass}`, 'utf-8').toString('base64')

const req = (path = '/', auth?: string) =>
  new Request('https://preview.example.test' + path, auth ? { headers: { Authorization: auth } } : {})

function spy(body = 'page') {
  const state = { calls: 0, res: new Response(body, { status: 200, headers: { 'Content-Type': 'text/html' } }) }
  const next = async () => {
    state.calls++
    return state.res
  }
  return { state, next }
}

const PW = 'a-long-password'

for (const [what, env] of [['unset', {}], ['empty', { PREVIEW_PASSWORD: '' }], ['11 characters', { PREVIEW_PASSWORD: 'elevenchars' }]] as const) {
  test(`password ${what}: 503 for everything outside /api/, nothing of the site`, async () => {
    for (const path of ['/', '/about/', '/robots.txt', '/sitemap.xml', '/blog/rss.xml', '/_img/a.jpg', '/assets/parts/a.js', '/api', '/apix', '/api/..%2fabout/', '/api/a.html']) {
      const { state, next } = spy('secret page')
      const res = await previewLock(req(path, basic('x', 'elevenchars')), env, next)
      assert.equal(res.status, 503, path)
      assert.equal(state.calls, 0, path)
      assert.equal(res.headers.get('X-Robots-Tag'), 'noindex, nofollow')
      assert.equal(res.headers.get('Cache-Control'), 'no-store')
      const body = await res.text()
      assert.match(body, /This preview is locked\. Its password is not set yet\./)
      assert.doesNotMatch(body, /secret page|elevenchars|\d\d/)
    }
  })
  test(`password ${what}: /api/ passes through untouched`, async () => {
    const { state, next } = spy()
    const res = await previewLock(req('/api/contact'), env, next)
    assert.equal(res, state.res)
    assert.equal(res.headers.get('X-Robots-Tag'), null)
  })
}

test('12 characters is long enough', async () => {
  const { next } = spy()
  const res = await previewLock(req('/', basic('x', 'twelve-chars')), { PREVIEW_PASSWORD: 'twelve-chars' }, next)
  assert.equal(res.status, 200)
})

test('no Authorization: 401 with challenge and noindex, next not called', async () => {
  const { state, next } = spy()
  const res = await previewLock(req(), { PREVIEW_PASSWORD: PW }, next)
  assert.equal(res.status, 401)
  assert.equal(res.headers.get('WWW-Authenticate'), 'Basic realm="Preview", charset="UTF-8"')
  assert.equal(res.headers.get('X-Robots-Tag'), 'noindex, nofollow')
  assert.equal(res.headers.get('Cache-Control'), 'no-store')
  assert.equal(await res.text(), 'Preview: sign in with the password you were given.\n')
  assert.equal(state.calls, 0)
})

test('wrong password: 401', async () => {
  const { state, next } = spy()
  const res = await previewLock(req('/', basic('x', 'nope')), { PREVIEW_PASSWORD: PW }, next)
  assert.equal(res.status, 401)
  assert.equal(res.headers.get('X-Robots-Tag'), 'noindex, nofollow')
  assert.equal(state.calls, 0)
})

test('right password, any username: 200, noindex, private no-store, body kept', async () => {
  const { state, next } = spy('hello page')
  const res = await previewLock(req('/', basic('anyone', PW)), { PREVIEW_PASSWORD: PW }, next)
  assert.equal(res.status, 200)
  assert.equal(res.headers.get('X-Robots-Tag'), 'noindex, nofollow')
  assert.equal(res.headers.get('Cache-Control'), 'private, no-store')
  assert.equal(res.headers.get('Content-Type'), 'text/html')
  assert.equal(await res.text(), 'hello page')
  assert.equal(state.calls, 1)
})

test('robots.txt without auth: 200, exact body, noindex, next not called', async () => {
  const { state, next } = spy()
  const res = await previewLock(req('/robots.txt'), { PREVIEW_PASSWORD: PW }, next)
  assert.equal(res.status, 200)
  assert.equal(res.headers.get('Content-Type'), 'text/plain; charset=utf-8')
  assert.equal(res.headers.get('X-Robots-Tag'), 'noindex, nofollow')
  assert.equal(await res.text(), 'User-agent: *\nDisallow: /\n')
  assert.equal(state.calls, 0)
})

test('garbage Basic header: 401, no throw', async () => {
  const { next } = spy()
  const res = await previewLock(req('/', 'Basic !!!notbase64'), { PREVIEW_PASSWORD: PW }, next)
  assert.equal(res.status, 401)
})

test('Bearer scheme: 401', async () => {
  const { next } = spy()
  const res = await previewLock(req('/', 'Bearer x'), { PREVIEW_PASSWORD: PW }, next)
  assert.equal(res.status, 401)
})

test('password with colons works (split on the first colon only)', async () => {
  const { next } = spy()
  const res = await previewLock(req('/', basic('u', 'aaaa:bbbb:cccc')), { PREVIEW_PASSWORD: 'aaaa:bbbb:cccc' }, next)
  assert.equal(res.status, 200)
})

test('non-ASCII password works (UTF-8)', async () => {
  const { next } = spy()
  const res = await previewLock(req('/', basic('u', 'pässwörd-lång')), { PREVIEW_PASSWORD: 'pässwörd-lång' }, next)
  assert.equal(res.status, 200)
})

test('immutable next response headers are copied, not mutated', async () => {
  const redirect = Response.redirect('https://preview.example.test/x', 302)
  const res = await previewLock(req('/', basic('u', PW)), { PREVIEW_PASSWORD: PW }, async () => redirect)
  assert.equal(res.status, 302)
  assert.equal(res.headers.get('X-Robots-Tag'), 'noindex, nofollow')
})

test('HEAD /robots.txt without auth is answered too', async () => {
  const { state, next } = spy()
  const res = await previewLock(new Request('https://preview.example.test/robots.txt', { method: 'HEAD' }), { PREVIEW_PASSWORD: PW }, next)
  assert.equal(res.status, 200)
  assert.equal(state.calls, 0)
})

test('the middleware passes /api/ without the password setting, and nothing else', async () => {
  const { state, next } = spy()
  assert.equal(await onRequest({ request: req('/api/contact'), env: {}, next }), state.res)
  assert.equal((await onRequest({ request: req('/about/'), env: {}, next })).status, 503)
  assert.equal(state.calls, 1)
})

test('the middleware locks with it', async () => {
  const { state, next } = spy()
  const res = await onRequest({ request: req('/about/'), env: { PREVIEW_PASSWORD: PW }, next })
  assert.equal(res.status, 401)
  assert.equal(state.calls, 0)
})
