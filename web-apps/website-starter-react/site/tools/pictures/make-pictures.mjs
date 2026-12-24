#!/usr/bin/env node
// node tools/pictures/make-pictures.mjs <plan.json> [--dry-run] [--out <dir>]
//
// Makes pictures of the site owner's own business with the image service Wavespeed (model gpt-image-2)
// and saves each as one WebP file in pictures/, where the build makes the smaller sizes. It lists them as
// AI-made in pictures/pictures-made.json. Use the person's own photos first. Each picture costs money on
// the owner's account; --dry-run shows the prompts and calls nothing.
//
// A picture takes minutes. Up to 3 are made at once, each waited for up to 10 minutes. The id of every
// order the service accepts is written to pictures/pictures-pending.json at once: run the same plan again
// and it is fetched by that id, not ordered and paid for again. A picture already made from the same
// words and shape is left as it is (delete its file to order a new one).
//
// The key is the site owner's own, in the environment variable PICTURES_API_KEY. It is never printed,
// logged, written or put in an error message.
//
// The plan: { "business", "style"?, "pictures": [ { "id", "shows", "aspect", "alt", "person"? } ] }

import { readFile, writeFile, mkdir, rename, rm } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { existsSync, realpathSync } from 'node:fs'

export const MODEL = 'gpt-image-2'
export const MAX_PICTURES = 12
/** The largest width the build uses. */
export const WIDTH = 2000
export const PICTURES_DIR = fileURLToPath(new URL('../../pictures', import.meta.url))
export const LIST_FILE = 'pictures-made.json'
/** Orders accepted by the service whose picture is not saved yet. */
export const PENDING_FILE = 'pictures-pending.json'
export const AT_ONCE = 3
export const API_BASE = 'https://api.wavespeed.ai/api/v3'
export const CREATE_URL = `${API_BASE}/openai/gpt-image-2/text-to-image`
export const POLL_MS = 5000
export const TIMEOUT_MS = 600000
export const GUARD =
  'Photographic, natural light, realistic. No text, no words, no letters, no logos, no watermarks. ' +
  'No recognisable real person. No brand names or trademarks.'
const ASPECTS = new Set(['1:1', '3:2', '2:3', '16:9', '9:16', '21:9', '4:5', '5:4', '4:3', '3:4'])
const LIKENESS = /\b(portrait|likeness|headshot|lookalike)\b|\bphoto(graph)? of (the |our |my )?(owner|founder|ceo|director|chef|baker)\b/i

export const SERVICES = ['wavespeed-gpt-image-2']
export const DEFAULT_SERVICE = SERVICES[0]
export const NO_KEY_MESSAGE =
  "No picture service key. Pictures are made only with the site owner's own image-service account: ask them for their key and set PICTURES_API_KEY, or use their own photos."

export class PlanError extends Error {}
// Exit 4: the owner's service or key is missing or not supported.
export class ServiceError extends Error {}

// Scrub the key from any text before it reaches output.
export function scrub(text, key) {
  let s = String(text ?? '')
  if (key) s = s.split(key).join('[key]')
  return s
}

export function buildPrompt(pic, style) {
  return [pic.shows.trim(), style ? `Look: ${style.trim()}` : '', GUARD].filter(Boolean).join('\n')
}

export function validatePlan(plan) {
  if (!plan || typeof plan !== 'object') throw new PlanError('plan must be a JSON object')
  if (plan.service !== undefined && !SERVICES.includes(plan.service)) throw new ServiceError(`plan.service "${plan.service}" is not supported. Supported: ${SERVICES.join(', ')}. Pictures are made only with the site owner's own image-service account.`)
  if (!plan.business || typeof plan.business !== 'string') throw new PlanError('plan.business is required: one line on whose business this is')
  if (!Array.isArray(plan.pictures) || plan.pictures.length === 0) throw new PlanError('plan.pictures must be a non-empty list')
  if (plan.pictures.length > MAX_PICTURES) throw new PlanError(`too many pictures: ${plan.pictures.length} (max ${MAX_PICTURES} per run)`)
  const seen = new Set()
  for (const p of plan.pictures) {
    const id = p && p.id
    if (!id || !/^[a-z0-9][a-z0-9-]*$/.test(id)) throw new PlanError(`picture id must be lowercase letters, digits and dashes: ${JSON.stringify(id)}`)
    if (seen.has(id)) throw new PlanError(`picture "${id}": duplicate id`)
    seen.add(id)
    if (!p.shows || typeof p.shows !== 'string') throw new PlanError(`picture "${id}": "shows" is required`)
    if (!p.alt) throw new PlanError(`picture "${id}": "alt" is required`)
    if (!ASPECTS.has(p.aspect)) throw new PlanError(`picture "${id}": aspect "${p.aspect}" not one of ${[...ASPECTS].join(', ')}`)
    if (p.person && (p.name || p.named)) throw new PlanError(`picture "${id}": refused, it shows a named person (${'a portrait or likeness'}); use the person's own photo instead`)
    if (LIKENESS.test(p.shows)) throw new PlanError(`picture "${id}": refused, "shows" asks for a portrait or likeness of a person; use the person's own photo instead`)
  }
}

export function getKey(env = process.env) {
  const key = (env.PICTURES_API_KEY || '').trim()
  if (!key) throw new ServiceError(NO_KEY_MESSAGE)
  return key
}

async function api(fetchFn, key, url, init, counter) {
  counter.calls++
  let res
  try {
    res = await fetchFn(url, { ...init, headers: { ...(init?.headers || {}), Authorization: `Bearer ${key}` } })
  } catch (e) {
    throw new Error(scrub(`network error: ${e.message}`, key))
  }
  const text = await res.text()
  let json
  try { json = JSON.parse(text) } catch { json = null }
  if (!res.ok) throw Object.assign(new Error(scrub(`HTTP ${res.status}: ${text.slice(0, 300)}`, key)), { status: res.status })
  return json
}

// One order. Returns its id as soon as the service has accepted it.
export async function order({ fetchFn, key, prompt, aspect, counter }) {
  const created = await api(fetchFn, key, CREATE_URL, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ prompt, aspect_ratio: aspect, resolution: '2k' }),
  }, counter)
  const id = created?.data?.id
  if (!id) throw new Error(scrub(`create response had no data.id: ${JSON.stringify(created).slice(0, 300)}`, key))
  return id
}

// Waits for an order and downloads it. Returns a Buffer, or throws Error with .moderated = true on failed.
export async function collect({ fetchFn, key, id, counter, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), pollMs = POLL_MS, timeoutMs = TIMEOUT_MS }) {
  let waited = 0
  for (;;) {
    const r = await api(fetchFn, key, `${API_BASE}/predictions/${id}/result`, { method: 'GET' }, counter)
    const status = r?.data?.status
    if (status === 'completed') {
      const url = r.data.outputs?.[0]
      if (!url) throw new Error('completed but no outputs[0]')
      counter.calls++
      const img = await fetchFn(url) // signed CDN url: no Authorization header
      if (!img.ok) throw new Error(`image download HTTP ${img.status}`)
      return Buffer.from(await img.arrayBuffer())
    }
    if (status === 'failed') { const e = new Error(scrub(`generation failed (likely moderation): ${r.data.error || ''}`, key)); e.moderated = true; throw e }
    if (waited >= timeoutMs) throw new Error(`still not ready after ${timeoutMs / 1000}s; run the same plan again to fetch it, at no new cost`)
    await sleep(pollMs); waited += pollMs
  }
}

async function readList(path) {
  let text
  try { text = await readFile(path, 'utf8') } catch (e) { if (e.code === 'ENOENT') return {}; throw e }
  // A list that cannot be read is not replaced: it may name pictures that are paid for.
  try { return JSON.parse(text).pictures || {} } catch { throw new PlanError(`${path} is not valid JSON. Repair or remove it, then run again.`) }
}

export async function run({ planPath, dryRun = false, outDir = PICTURES_DIR, fetchFn = globalThis.fetch, env = process.env, log = console.log, sleep, pollMs, timeoutMs, keyFn = getKey, now = () => new Date() }) {
  const plan = JSON.parse(await readFile(planPath, 'utf8'))
  validatePlan(plan)
  const service = plan.service || DEFAULT_SERVICE
  const prompts = plan.pictures.map((p) => ({ pic: p, prompt: buildPrompt(p, plan.style) }))
  if (dryRun) {
    for (const { pic, prompt } of prompts) log(`--- ${pic.id} (${pic.aspect}) ---\n${prompt}`)
    log(`dry run: ${prompts.length} pictures, 0 API calls`)
    return { count: prompts.length, calls: 0, skipped: [] }
  }
  const key = keyFn(env)
  const sharp = (await import('sharp')).default
  const counter = { calls: 0 }
  await mkdir(outDir, { recursive: true })
  const manifest = { pictures: await readList(join(outDir, LIST_FILE)) }
  const pending = await readList(join(outDir, PENDING_FILE))
  // A file this tool did not make (the person's own photo) is never overwritten, and nothing is paid for it.
  const taken = prompts.filter(({ pic }) => !manifest.pictures[pic.id] && existsSync(join(outDir, `${pic.id}.webp`)))
  if (taken.length) throw new PlanError(`already in ${outDir} and not made by this tool: ${taken.map(({ pic }) => `${pic.id}.webp`).join(', ')}. Give the picture another id.`)

  // One write at a time, each to a new file that then takes the old one's place.
  let writing = Promise.resolve()
  const save = (file, pictures) => (writing = writing.then(async () => {
    const path = join(outDir, file)
    if (file === PENDING_FILE && !Object.keys(pictures).length) return rm(path, { force: true })
    await writeFile(`${path}.new`, JSON.stringify({ pictures }, null, 2) + '\n')
    await rename(`${path}.new`, path)
  }))
  const forget = async (id) => { delete pending[id]; await save(PENDING_FILE, pending) }

  const skipped = []
  let ordered = 0
  let fetched = 0
  let kept = 0
  let made = 0
  const wait = (id) => collect({ fetchFn, key, id, counter, sleep, pollMs, timeoutMs })

  /** The picture's bytes: from an earlier order for the same words and shape, else from a new one. */
  async function obtain(pic, prompt) {
    const before = pending[pic.id]
    if (before && before.prompt === prompt && before.aspect === pic.aspect) {
      try {
        const buf = await wait(before.request)
        fetched++
        return buf
      } catch (e) {
        // Only when the service says the order failed or is gone is it ordered again.
        if (!e.moderated && ![404, 410].includes(e.status)) throw e
        log(`${pic.id}: the earlier order gave no picture, ordering again`)
        await forget(pic.id)
      }
    }
    for (let attempt = 1; ; attempt++) {
      const request = await order({ fetchFn, key, prompt, aspect: pic.aspect, counter })
      ordered++
      pending[pic.id] = { request, prompt, aspect: pic.aspect }
      await save(PENDING_FILE, pending)
      try {
        return await wait(request)
      } catch (e) {
        if (!e.moderated) throw e
        await forget(pic.id)
        if (attempt > 1) throw e
        log(`${pic.id}: failed, retrying once`)
      }
    }
  }

  async function make({ pic, prompt }) {
    const file = `${pic.id}.webp`
    const done = manifest.pictures[pic.id]
    if (done && done.prompt === prompt && done.aspect === pic.aspect && existsSync(join(outDir, file))) { kept++; return }
    try {
      const buf = await obtain(pic, prompt)
      const { data, info } = await sharp(buf).rotate().resize({ width: WIDTH, withoutEnlargement: true }).webp({ quality: 82 }).toBuffer({ resolveWithObject: true })
      await writeFile(join(outDir, file), data)
      manifest.pictures[pic.id] = {
        file, width: info.width, height: info.height, alt: pic.alt, aspect: pic.aspect,
        prompt, model: MODEL, service, date: now().toISOString().slice(0, 10),
        aiGenerated: true, replaceWithOwnPhoto: true,
      }
      await save(LIST_FILE, manifest.pictures)
      await forget(pic.id)
      made++
    } catch (e) {
      skipped.push({ id: pic.id, reason: scrub(e.message, key) })
      log(`${pic.id}: skipped, ${scrub(e.message, key)}`)
    }
  }

  const queue = [...prompts]
  await Promise.all(Array.from({ length: AT_ONCE }, async () => { while (queue.length) await make(queue.shift()) }))
  log(`made ${made} of ${prompts.length} pictures: ${ordered} ordered, ${fetched} fetched from an earlier order, ${kept + skipped.length} skipped${kept ? ` (${kept} already made)` : ''}${skipped.length ? ` (not made: ${skipped.map((s) => s.id).join(', ')})` : ''}; ${counter.calls} API calls`)
  return { count: made, calls: counter.calls, skipped, ordered, fetched, kept }
}

const isMain = (() => { try { return import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href } catch { return false } })()
if (isMain) {
  const args = process.argv.slice(2)
  const planPath = args.find((a) => !a.startsWith('--'))
  const oi = args.indexOf('--out')
  if (!planPath) { console.error('usage: make-pictures.mjs <plan.json> [--dry-run] [--out <dir>]'); process.exit(1) }
  run({ planPath: resolve(planPath), dryRun: args.includes('--dry-run'), outDir: oi > -1 ? resolve(args[oi + 1]) : PICTURES_DIR })
    .then((r) => process.exit(r.skipped.length ? 3 : 0))
    .catch((e) => { console.error(e.message); process.exit(e instanceof ServiceError ? 4 : e instanceof PlanError ? 2 : 1) })
}
