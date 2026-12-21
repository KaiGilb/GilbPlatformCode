import { test } from 'node:test'
import assert from 'node:assert/strict'
import { previewLock } from '../preview-lock.ts'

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

test('password unset: passes through the exact response, no noindex', async () => {
  const { state, next } = spy()
  const res = await previewLock(req(), {}, next)
  assert.equal(res, state.res)
  assert.equal(state.calls, 1)
  assert.equal(res.headers.get('X-Robots-Tag'), null)
})

test('password empty string: same as unset', async () => {
  const { state, next } = spy()
  const res = await previewLock(req(), { PREVIEW_PASSWORD: '' }, next)
  assert.equal(res, state.res)
  assert.equal(res.headers.get('X-Robots-Tag'), null)
})

test('no Authorization: 401 with challenge and noindex, next not called', async () => {
  const { state, next } = spy()
  const res = await previewLock(req(), { PREVIEW_PASSWORD: 'pw' }, next)
  assert.equal(res.status, 401)
  assert.equal(res.headers.get('WWW-Authenticate'), 'Basic realm="Preview", charset="UTF-8"')
  assert.equal(res.headers.get('X-Robots-Tag'), 'noindex, nofollow')
  assert.equal(res.headers.get('Cache-Control'), 'no-store')
  assert.equal(await res.text(), 'Preview: sign in with the password you were given.\n')
  assert.equal(state.calls, 0)
})

test('wrong password: 401', async () => {
  const { state, next } = spy()
  const res = await previewLock(req('/', basic('x', 'nope')), { PREVIEW_PASSWORD: 'pw' }, next)
  assert.equal(res.status, 401)
  assert.equal(res.headers.get('X-Robots-Tag'), 'noindex, nofollow')
  assert.equal(state.calls, 0)
})

test('right password, any username: 200, noindex, private no-store, body kept', async () => {
  const { state, next } = spy('hello page')
  const res = await previewLock(req('/', basic('anyone', 'pw')), { PREVIEW_PASSWORD: 'pw' }, next)
  assert.equal(res.status, 200)
  assert.equal(res.headers.get('X-Robots-Tag'), 'noindex, nofollow')
  assert.equal(res.headers.get('Cache-Control'), 'private, no-store')
  assert.equal(res.headers.get('Content-Type'), 'text/html')
  assert.equal(await res.text(), 'hello page')
  assert.equal(state.calls, 1)
})

test('robots.txt without auth: 200, exact body, noindex, next not called', async () => {
  const { state, next } = spy()
  const res = await previewLock(req('/robots.txt'), { PREVIEW_PASSWORD: 'pw' }, next)
  assert.equal(res.status, 200)
  assert.equal(res.headers.get('Content-Type'), 'text/plain; charset=utf-8')
  assert.equal(res.headers.get('X-Robots-Tag'), 'noindex, nofollow')
  assert.equal(await res.text(), 'User-agent: *\nDisallow: /\n')
  assert.equal(state.calls, 0)
})

test('garbage Basic header: 401, no throw', async () => {
  const { next } = spy()
  const res = await previewLock(req('/', 'Basic !!!notbase64'), { PREVIEW_PASSWORD: 'pw' }, next)
  assert.equal(res.status, 401)
})

test('Bearer scheme: 401', async () => {
  const { next } = spy()
  const res = await previewLock(req('/', 'Bearer x'), { PREVIEW_PASSWORD: 'pw' }, next)
  assert.equal(res.status, 401)
})

test('password with colons works (split on the first colon only)', async () => {
  const { next } = spy()
  const res = await previewLock(req('/', basic('u', 'a:b:c')), { PREVIEW_PASSWORD: 'a:b:c' }, next)
  assert.equal(res.status, 200)
})

test('non-ASCII password works (UTF-8)', async () => {
  const { next } = spy()
  const res = await previewLock(req('/', basic('u', 'pässwörd')), { PREVIEW_PASSWORD: 'pässwörd' }, next)
  assert.equal(res.status, 200)
})

test('immutable next response headers are copied, not mutated', async () => {
  const redirect = Response.redirect('https://preview.example.test/x', 302)
  const res = await previewLock(req('/', basic('u', 'pw')), { PREVIEW_PASSWORD: 'pw' }, async () => redirect)
  assert.equal(res.status, 302)
  assert.equal(res.headers.get('X-Robots-Tag'), 'noindex, nofollow')
})
