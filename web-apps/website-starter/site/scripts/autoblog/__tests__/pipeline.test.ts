import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, existsSync, readdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { runPipeline, PATHS } from '../lib/pipeline.ts'

const __filename = fileURLToPath(import.meta.url)
const __dirname = dirname(__filename)

const REPO_ROOT = resolve(__dirname, '..', '..', '..')
const FIXTURE_DIR = resolve(__dirname, '..', 'fixtures')
const SAMPLE = resolve(FIXTURE_DIR, 'sample-dialogue.json')
const FORBIDDEN_FIXTURE = resolve(FIXTURE_DIR, 'forbidden-test-dialogue.json')

function makeStream(): { write: (s: string) => boolean; get: () => string } {
  let buf = ''
  return {
    write: (s: string) => { buf += s; return true },
    get: () => buf,
  }
}

test('pipeline: end-to-end MockClient → draft file lands', async () => {
  const outDir = mkdtempSync(join(tmpdir(), 'autoblog-out-'))
  const stdout = makeStream()
  const stderr = makeStream()
  const code = await runPipeline(
    ['--provider=mock', SAMPLE],
    {
      cwd: process.cwd(),
      env: { ...process.env, ANTHROPIC_API_KEY: '' },
      stdout, stderr,
      pathsOverride: { draftDir: outDir },
    },
  )
  assert.equal(code, 0, `expected 0; stderr=${stderr.get()}; stdout=${stdout.get()}`)
  const written = readdirSync(outDir).filter((f) => f.endsWith('.md'))
  assert.equal(written.length, 1, `expected 1 draft, got ${written.length}`)
  const content = readFileSync(join(outDir, written[0]), 'utf-8')
  assert.ok(content.startsWith('---\n'), 'starts with frontmatter')
  assert.match(content, /^title: "Houseplants that survive a room with almost no sun"$/m)
  assert.match(content, /^draft: true$/m)
  assert.match(content, /^source_dialogue_id: "sample-houseplant-001"$/m)
  assert.match(content, /^voice_match_score: 0\.85$/m)
})

test('pipeline: --validate-fixture exits 0 without LLM', async () => {
  const stdout = makeStream()
  const stderr = makeStream()
  const code = await runPipeline(
    ['--validate-fixture', SAMPLE],
    {
      cwd: process.cwd(),
      env: process.env,
      stdout, stderr,
    },
  )
  assert.equal(code, 0)
  assert.match(stdout.get(), /Dialogue validated/)
})

test('pipeline: forbidden fixture → QualityGate exit 3, no file written', async () => {
  const outDir = mkdtempSync(join(tmpdir(), 'autoblog-bad-'))
  const stdout = makeStream()
  const stderr = makeStream()
  const code = await runPipeline(
    ['--provider=mock', FORBIDDEN_FIXTURE],
    {
      cwd: process.cwd(),
      env: { ...process.env, ANTHROPIC_API_KEY: '' },
      stdout, stderr,
      pathsOverride: { draftDir: outDir },
    },
  )
  assert.equal(code, 3, `expected 3; stderr=${stderr.get()}`)
  assert.match(stderr.get(), /Q_FORBIDDEN_TOKEN/)
  const written = readdirSync(outDir).filter((f) => f.endsWith('.md'))
  assert.equal(written.length, 0, 'no draft should be written on quality fail')
})

test('pipeline: --dry-run passes pipeline but writes no file', async () => {
  const outDir = mkdtempSync(join(tmpdir(), 'autoblog-dry-'))
  const stdout = makeStream()
  const stderr = makeStream()
  const code = await runPipeline(
    ['--provider=mock', '--dry-run', SAMPLE],
    {
      cwd: process.cwd(),
      env: { ...process.env, ANTHROPIC_API_KEY: '' },
      stdout, stderr,
      pathsOverride: { draftDir: outDir },
    },
  )
  assert.equal(code, 0, `expected 0; stderr=${stderr.get()}`)
  assert.match(stdout.get(), /dry-run OK/)
  const written = readdirSync(outDir).filter((f) => f.endsWith('.md'))
  assert.equal(written.length, 0)
})

test('pipeline: missing input file → exit 1', async () => {
  const stdout = makeStream()
  const stderr = makeStream()
  const code = await runPipeline(
    ['--provider=mock', '/no/such/dialogue.json'],
    {
      cwd: process.cwd(),
      env: process.env,
      stdout, stderr,
    },
  )
  assert.equal(code, 1)
  assert.match(stderr.get(), /Input file not found/)
})

test('pipeline: PATHS resolves to real repo dirs', () => {
  assert.ok(existsSync(PATHS.blogDir), `blogDir should exist: ${PATHS.blogDir}`)
  assert.ok(existsSync(PATHS.seoRefsDir), `seoRefsDir should exist: ${PATHS.seoRefsDir}`)
  // REPO_ROOT sanity
  assert.ok(existsSync(join(REPO_ROOT, 'package.json')))
})
