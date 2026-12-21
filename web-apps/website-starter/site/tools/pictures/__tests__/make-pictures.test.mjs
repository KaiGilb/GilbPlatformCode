import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, writeFile, readFile, readdir, mkdir, copyFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import sharp from 'sharp'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'
import { buildPrompt, validatePlan, run, getKey, resolveKey, loadOperatorModule, GUARD, PlanError, ServiceError, OperatorError, NO_KEY_MESSAGE, OPERATOR_UNAVAILABLE } from '../make-pictures.mjs'

const KEY = 'sk-test-SECRETKEY123456'
const okFetch = (png) => async (url) => {
  if (url.endsWith('/text-to-image')) return { ok: true, status: 200, text: async () => JSON.stringify({ data: { id: 'p1' } }) }
  if (url.includes('/predictions/')) return { ok: true, status: 200, text: async () => JSON.stringify({ data: { status: 'completed', outputs: ['https://cdn.example/x.png'] } }) }
  return { ok: true, status: 200, arrayBuffer: async () => png }
}
const plan = (extra = {}) => ({
  business: 'A small bakery', style: 'warm light, cream and brown',
  pictures: [{ id: 'hero', shows: 'a sourdough loaf on a wooden counter', aspect: '16:9', alt: 'A loaf', usedOn: '/', ...extra }],
})
async function setup(p) {
  const dir = await mkdtemp(join(tmpdir(), 'pics-'))
  const planPath = join(dir, 'plan.json')
  await writeFile(planPath, JSON.stringify(p))
  return { dir, planPath, out: join(dir, 'out') }
}

test('prompt includes shows, style and guard text', () => {
  const p = buildPrompt(plan().pictures[0], 'warm light')
  assert.match(p, /sourdough loaf/); assert.match(p, /warm light/); assert.ok(p.includes(GUARD))
  assert.match(GUARD, /no text/i); assert.match(GUARD, /no logos/i); assert.match(GUARD, /no watermarks/i)
})

test('named person is refused, naming the picture', () => {
  assert.throws(() => validatePlan(plan({ id: 'owner', person: true, name: 'Jane Doe' })), (e) => e instanceof PlanError && /owner/.test(e.message))
  assert.throws(() => validatePlan(plan({ shows: 'a portrait of the owner' })), PlanError)
  validatePlan(plan({ person: true, shows: 'unnamed people at a long table' })) // generic people are fine
})

test('more than 12 pictures refused', () => {
  const p = plan(); p.pictures = Array.from({ length: 13 }, (_, i) => ({ ...p.pictures[0], id: `p${i}` }))
  assert.throws(() => validatePlan(p), /max 12/)
})

test('--dry-run makes no fetch and no key lookup', async () => {
  const { planPath, out } = await setup(plan())
  let fetched = 0; const lines = []
  const r = await run({ planPath, dryRun: true, outDir: out, fetchFn: () => { fetched++ }, keyFn: () => { throw new Error('key read') }, log: (l) => lines.push(l) })
  assert.equal(fetched, 0); assert.equal(r.calls, 0)
  assert.match(lines.join('\n'), /sourdough/)
})

test('writes webp at 1600 and 800, manifest, and never leaks the key', async () => {
  const { dir, planPath, out } = await setup(plan())
  const png = await sharp({ create: { width: 2000, height: 1125, channels: 3, background: '#a66' } }).png().toBuffer()
  const urls = []
  const fetchFn = async (url, init) => {
    urls.push(url)
    if (url.endsWith('/text-to-image')) return { ok: true, text: async () => JSON.stringify({ data: { id: 'abc' } }) }
    if (url.includes('/predictions/abc/result')) return { ok: true, text: async () => JSON.stringify({ data: { status: 'completed', outputs: ['https://cdn.example/x.png'] } }) }
    return { ok: true, arrayBuffer: async () => png }
  }
  const lines = []
  const r = await run({ planPath, outDir: out, fetchFn, keyFn: () => KEY, log: (l) => lines.push(l), sleep: async () => {}, now: () => new Date('2026-12-21T00:00:00Z') })
  assert.equal(r.calls, 3)
  assert.deepEqual((await readdir(out)).sort(), ['hero-1600.webp', 'hero-800.webp', 'manifest.json'])
  assert.equal((await sharp(join(out, 'hero-800.webp')).metadata()).width, 800)
  const m = JSON.parse(await readFile(join(out, 'manifest.json'), 'utf8')).pictures.hero
  assert.equal(m.aiGenerated, true); assert.equal(m.replaceWithOwnPhoto, true); assert.equal(m.model, 'gpt-image-2')
  assert.equal(m.date, '2026-12-21'); assert.equal(m.alt, 'A loaf'); assert.equal(m.usedOn, '/'); assert.ok(m.prompt.includes(GUARD))
  assert.ok(![...lines, JSON.stringify(m)].join('\n').includes(KEY))
  const files = await Promise.all((await readdir(out)).map((f) => readFile(join(out, f))))
  assert.ok(!files.some((b) => b.includes(KEY)))
})

test('API error message never contains the key', async () => {
  const { planPath, out } = await setup(plan())
  const fetchFn = async () => ({ ok: false, status: 401, text: async () => `bad token ${KEY}` })
  const lines = []
  const r = await run({ planPath, outDir: out, fetchFn, keyFn: () => KEY, log: (l) => lines.push(l), sleep: async () => {} })
  assert.equal(r.skipped.length, 1)
  assert.ok(![...lines, JSON.stringify(r)].join('\n').includes(KEY))
})

const TOOL = fileURLToPath(new URL('../make-pictures.mjs', import.meta.url))

test('owner path unchanged: PICTURES_API_KEY used, account owner, Keychain never called', async () => {
  const { planPath, out } = await setup(plan())
  const png = await sharp({ create: { width: 64, height: 36, channels: 3, background: '#a33' } }).png().toBuffer()
  let keychain = 0; const auth = []
  const inner = okFetch(png)
  const fetchFn = async (url, init) => { auth.push(init?.headers?.Authorization); return inner(url, init) }
  await run({ planPath, outDir: out, fetchFn, env: { PICTURES_API_KEY: KEY }, exec: () => { keychain++ }, log: () => {}, sleep: async () => {} })
  assert.ok(auth.includes(`Bearer ${KEY}`)); assert.equal(keychain, 0)
  assert.equal(JSON.parse(await readFile(join(out, 'manifest.json'), 'utf8')).pictures.hero.account, 'owner')
})

test('missing PICTURES_API_KEY throws the plain message, no network call, no Keychain call', async () => {
  const { planPath, out } = await setup(plan())
  let fetched = 0, keychain = 0
  await assert.rejects(run({ planPath, outDir: out, env: {}, fetchFn: () => { fetched++ }, exec: () => { keychain++ }, log: () => {} }),
    (e) => e instanceof ServiceError && e.message === NO_KEY_MESSAGE)
  assert.equal(fetched, 0); assert.equal(keychain, 0)
  assert.throws(() => getKey({ WAVESPEED_API_KEY: 'x' }), ServiceError) // other variables are not read
  assert.equal(getKey({ PICTURES_API_KEY: ' k ' }), 'k')
})

test('CLI exits 4 with the message when PICTURES_API_KEY is missing', async () => {
  const { planPath } = await setup(plan())
  const r = spawnSync(process.execPath, [TOOL, planPath], { env: { PATH: process.env.PATH, HOME: '/nonexistent' }, encoding: 'utf8' })
  assert.equal(r.status, 4)
  assert.ok(r.stderr.includes(NO_KEY_MESSAGE))
})

test('service defaults to wavespeed-gpt-image-2 and is recorded; unknown exits 4', async () => {
  const { planPath, out } = await setup(plan())
  const png = await sharp({ create: { width: 64, height: 36, channels: 3, background: '#a33' } }).png().toBuffer()
  const fetchFn = async (url) => {
    if (url.endsWith('/text-to-image')) return { ok: true, status: 200, text: async () => JSON.stringify({ data: { id: 'p1' } }) }
    if (url.includes('/predictions/')) return { ok: true, status: 200, text: async () => JSON.stringify({ data: { status: 'completed', outputs: ['https://cdn.example/x.png'] } }) }
    return { ok: true, status: 200, arrayBuffer: async () => png }
  }
  await run({ planPath, outDir: out, fetchFn, keyFn: () => KEY, log: () => {}, sleep: async () => {} })
  const m = JSON.parse(await readFile(join(out, 'manifest.json'), 'utf8')).pictures.hero
  assert.equal(m.service, 'wavespeed-gpt-image-2')
  assert.throws(() => validatePlan({ ...plan(), service: 'other' }), (e) => e instanceof ServiceError && /not supported/.test(e.message))
  validatePlan({ ...plan(), service: 'wavespeed-gpt-image-2' })
  const bad = await setup({ ...plan(), service: 'other' })
  const r = spawnSync(process.execPath, [TOOL, bad.planPath, '--dry-run'], { encoding: 'utf8' })
  assert.equal(r.status, 4)
})

test('the tool itself holds no Keychain call and no operator names; the operator account lives only in operator.private.mjs', async () => {
  const src = await readFile(TOOL, 'utf8')
  assert.ok(!src.includes('find-generic-password'))
  assert.ok(!/execFileSync|userInfo/.test(src))
  assert.ok(!/OPERATORS|OPERATOR_REFUSAL/.test(src))
})

test('operator account asked for but its file is absent: exit-5 error "not available", no key read, no network call', async () => {
  const { planPath, out } = await setup(plan())
  let fetched = 0, keychain = 0
  await assert.rejects(run({ planPath, outDir: out, operator: true, operatorModule: null, env: { PICTURES_OPERATOR: 'gilb', PICTURES_API_KEY: KEY }, fetchFn: () => { fetched++ }, exec: () => { keychain++ }, log: () => {} }),
    (e) => e instanceof OperatorError && e.message === OPERATOR_UNAVAILABLE)
  assert.equal(fetched, 0); assert.equal(keychain, 0)
})

test('CLI --operator-account (and --operator) from a copy without operator.private.mjs exits 5 "not available"', async () => {
  const { dir, planPath } = await setup(plan())
  const copy = join(dir, 'copy'); await mkdir(copy)
  await copyFile(TOOL, join(copy, 'make-pictures.mjs'))   // only the tool: no operator.private.mjs beside it
  for (const flag of ['--operator-account', '--operator']) {
    const r = spawnSync(process.execPath, [join(copy, 'make-pictures.mjs'), planPath, flag], { env: { PATH: process.env.PATH, HOME: '/nonexistent', PICTURES_OPERATOR: 'gilb', PICTURES_API_KEY: KEY }, encoding: 'utf8' })
    assert.equal(r.status, 5, flag)
    assert.equal(r.stderr.trim(), OPERATOR_UNAVAILABLE)
  }
})

test('without --operator-account the owner key is used even if the operator file exists', async () => {
  const r = await resolveKey({ operator: false, env: { PICTURES_API_KEY: KEY } })
  assert.deepEqual(r, { key: KEY, account: 'owner' })
  assert.equal(typeof loadOperatorModule, 'function')
})
