import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, writeFile, readFile, readdir } from 'node:fs/promises'
import { rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import sharp from 'sharp'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'
import { buildPrompt, validatePlan, run, getKey, GUARD, LIST_FILE, PICTURES_DIR, PlanError, ServiceError, NO_KEY_MESSAGE } from '../make-pictures.mjs'

const KEY = 'sk-test-SECRETKEY123456'
const made = []
process.on('exit', () => made.forEach((dir) => rmSync(dir, { recursive: true, force: true })))
const okFetch = (png) => async (url) => {
  if (url.endsWith('/text-to-image')) return { ok: true, status: 200, text: async () => JSON.stringify({ data: { id: 'p1' } }) }
  if (url.includes('/predictions/')) return { ok: true, status: 200, text: async () => JSON.stringify({ data: { status: 'completed', outputs: ['https://cdn.example/x.png'] } }) }
  return { ok: true, status: 200, arrayBuffer: async () => png }
}
const plan = (extra = {}) => ({
  business: 'A small bakery', style: 'warm light, cream and brown',
  pictures: [{ id: 'hero', shows: 'a sourdough loaf on a wooden counter', aspect: '16:9', alt: 'A loaf', ...extra }],
})
async function setup(p) {
  const dir = await mkdtemp(join(tmpdir(), 'pics-'))
  made.push(dir)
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

const picture = () => sharp({ create: { width: 2400, height: 1350, channels: 3, background: '#a66' } }).png().toBuffer()
const quiet = { log: () => {}, sleep: async () => {} }

test('writes one WebP of at most 2000 px and the list, and never leaks the key', async () => {
  const { planPath, out } = await setup(plan())
  const lines = []
  const r = await run({ planPath, outDir: out, fetchFn: okFetch(await picture()), keyFn: () => KEY, log: (l) => lines.push(l), sleep: async () => {}, now: () => new Date('2026-12-21T00:00:00Z') })
  assert.equal(r.calls, 3)
  assert.deepEqual((await readdir(out)).sort(), ['hero.webp', LIST_FILE])
  assert.equal((await sharp(join(out, 'hero.webp')).metadata()).width, 2000)
  const m = JSON.parse(await readFile(join(out, LIST_FILE), 'utf8')).pictures.hero
  assert.equal(m.aiGenerated, true); assert.equal(m.replaceWithOwnPhoto, true); assert.equal(m.model, 'gpt-image-2')
  assert.equal(m.date, '2026-12-21'); assert.equal(m.alt, 'A loaf'); assert.ok(m.prompt.includes(GUARD))
  assert.ok(![...lines, JSON.stringify(m)].join('\n').includes(KEY))
  assert.ok(!(await readFile(join(out, 'hero.webp'))).includes(KEY))
})

test('the pictures folder of the site is where they go by default', () => {
  assert.equal(PICTURES_DIR, fileURLToPath(new URL('../../../pictures', import.meta.url)))
})

test("a person's own picture with the same name is never overwritten, and nothing is paid", async () => {
  const { planPath, out } = await setup(plan())
  await mkdir(out, { recursive: true })
  await writeFile(join(out, 'hero.webp'), 'mine')
  let fetched = 0
  await assert.rejects(run({ planPath, outDir: out, keyFn: () => KEY, fetchFn: () => { fetched++ }, ...quiet }), (e) => e instanceof PlanError && /hero\.webp/.test(e.message))
  assert.equal(fetched, 0)
  assert.equal(await readFile(join(out, 'hero.webp'), 'utf8'), 'mine')
})

test('API error message never contains the key', async () => {
  const { planPath, out } = await setup(plan())
  const fetchFn = async () => ({ ok: false, status: 401, text: async () => `bad token ${KEY}` })
  const lines = []
  const r = await run({ planPath, outDir: out, fetchFn, keyFn: () => KEY, log: (l) => lines.push(l), sleep: async () => {} })
  assert.equal(r.skipped.length, 1)
  assert.ok(![...lines, JSON.stringify(r)].join('\n').includes(KEY))
})

test('only PICTURES_API_KEY is read; without it nothing is called', async () => {
  const { planPath, out } = await setup(plan())
  let fetched = 0
  await assert.rejects(run({ planPath, outDir: out, env: {}, fetchFn: () => { fetched++ }, log: () => {} }),
    (e) => e instanceof ServiceError && e.message === NO_KEY_MESSAGE)
  assert.equal(fetched, 0)
  assert.throws(() => getKey({ WAVESPEED_API_KEY: 'x' }), ServiceError)
  assert.equal(getKey({ PICTURES_API_KEY: ' k ' }), 'k')
})

const TOOL = fileURLToPath(new URL('../make-pictures.mjs', import.meta.url))

test('the command exits 4 without a key and for a service it does not know', async () => {
  const { planPath } = await setup(plan())
  const r = spawnSync(process.execPath, [TOOL, planPath], { env: { PATH: process.env.PATH, HOME: '/nonexistent' }, encoding: 'utf8' })
  assert.equal(r.status, 4)
  assert.ok(r.stderr.includes(NO_KEY_MESSAGE))
  const bad = await setup({ ...plan(), service: 'other' })
  assert.equal(spawnSync(process.execPath, [TOOL, bad.planPath, '--dry-run'], { encoding: 'utf8' }).status, 4)
})
