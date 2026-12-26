import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises'
import { createServer } from 'node:net'
import { join } from 'node:path'
import { site, runOwn, processesOf, report } from './helpers.mjs'

const PAGE = '<!doctype html><html lang="en"><title>t</title><body><main><h1>Hello</h1></main></body></html>'
const FULL = ['--route', '/', '--route', '/about', '--sizes', '400x600,800x600', '--schemes', 'light,dark', '--dsf', '1']
const SMALL = ['--sizes', '400x600', '--schemes', 'light,dark', '--dsf', '1']
const ONE = { KZ_SEE_ONE_PROCESS: '1' }

const twoPages = async () => {
  const dir = await site(PAGE)
  await mkdir(join(dir, 'about'))
  await writeFile(join(dir, 'about', 'index.html'), PAGE)
  return dir
}
const md = (out) => readFile(join(out, 'report.md'), 'utf8')

test('outside a sandbox: the normal way, every check run', async () => {
  const r = await runOwn(await twoPages(), FULL)
  assert.equal(r.status, 0, r.stderr)
  const j = await report(r.out)
  assert.equal(j.browser.mode, 'normal')
  assert.deepEqual(j.missing, [])
  assert.match(await md(r.out), /All 12 checks were run\./)
})

test('one process: every picture and axe scan, and no process left', async () => {
  const r = await runOwn(await twoPages(), FULL, { env: ONE })
  assert.equal(r.status, 0, r.stderr + r.stdout)
  for (const folder of ['root', 'about']) {
    const files = await readdir(join(r.out, folder))
    assert.equal(files.filter((f) => f.endsWith('-full.png')).length, 4)
    assert.equal(files.filter((f) => f.endsWith('-fold.png')).length, 4)
  }
  const j = await report(r.out)
  assert.equal(j.browser.mode, 'one-process')
  assert.equal(j.axe.length, 4)
  assert.ok(j.axe.every((a) => !a.error && Array.isArray(a.violations)))
  assert.deepEqual(processesOf(r.tmp), [])
})

test('one process: a page too long for one shot still gets its full-page picture', async () => {
  const dir = await site('<!doctype html><body style="margin:0"><div style="height:9000px"></div></body>')
  const r = await runOwn(dir, ['--sizes', '400x600', '--schemes', 'light', '--dsf', '2', '--no-axe'], { env: ONE })
  assert.equal(r.status, 0, r.stderr + r.stdout)
  const [combo] = (await report(r.out)).combos
  assert.ok(combo.fullScale < 2)
  assert.ok(existsSync(combo.full))
  assert.deepEqual(processesOf(r.tmp), [])
})

// This one rule is what a chat's sandbox does to the browser: it may not register a Mach service.
test('under the sandbox rule it finds out by itself, Lighthouse too', { skip: process.platform !== 'darwin' && 'sandbox-exec is only on a Mac' }, async () => {
  const r = await runOwn(await site(PAGE), [...SMALL, '--lighthouse'], { wrap: ['/usr/bin/sandbox-exec', '-p', '(version 1)(allow default)(deny mach-register)'] })
  assert.equal(r.status, 0, r.stderr + r.stdout)
  const j = await report(r.out)
  assert.equal(j.browser.mode, 'one-process')
  assert.equal(j.lighthouse.runs.length, 2)
  for (const run of j.lighthouse.runs) assert.ok(Object.values(run.scores).every((s) => typeof s === 'number'), JSON.stringify(run))
  assert.deepEqual(processesOf(r.tmp), [])
})

// the test's own loop is blocked while the tool runs, so this server takes the call and never answers
const silent = createServer()
await new Promise((r) => silent.listen(0, '127.0.0.1', r))
silent.unref()

const STUCK = {
  'a script whose server never answers': `<!doctype html><body><script src="http://127.0.0.1:${silent.address().port}/never.js"></script></body>`,
  'a script that loops for ever': '<!doctype html><body><script>for (;;) {}</script></body>',
}
for (const [name, html] of Object.entries(STUCK)) for (const [mode, env] of [['normal', {}], ['one-process', ONE]]) {
  test(`${mode}: ${name} ends at the limit and is reported as missing`, async () => {
    const r = await runOwn(await site(html), [...SMALL, '--limit', '8', '--timeout', '3000'], { env })
    assert.ok(r.ms < 25000, `took ${r.ms} ms`)
    assert.equal(r.status, 3, r.stderr + r.stdout)
    assert.match(await md(r.out), /INCOMPLETE: 4 of 4 checks are missing/)
    const j = await report(r.out)
    assert.equal(j.browser.mode, mode)
    for (const check of ['/ 400x600 light:', '/ 400x600 dark:', 'axe / light:', 'axe / dark:']) assert.ok(j.missing.some((m) => m.startsWith(check)), `${check} in ${j.missing}`)
    assert.deepEqual(processesOf(r.tmp), [])
  })
}

test('a page that never finishes leaves no Lighthouse Chrome behind', async () => {
  const r = await runOwn(await site(STUCK['a script that loops for ever']), [...SMALL, '--no-axe', '--lighthouse', '--limit', '20', '--timeout', '3000'], { env: ONE })
  assert.ok(r.ms < 37000, `took ${r.ms} ms`)
  assert.equal(r.status, 3, r.stderr + r.stdout)
  const j = await report(r.out)
  assert.ok(['desktop', 'mobile'].every((p) => j.missing.some((m) => m.startsWith(`lighthouse / ${p}:`))), j.missing.join('\n'))
  assert.deepEqual(processesOf(r.tmp), [])
})

test('one process refuses an address that is not on this computer, and says why', async () => {
  const r = await runOwn('https://example.com', [], { env: ONE })
  assert.equal(r.status, 2)
  assert.match(r.stderr, /opens only pages on this computer, not https:\/\/example\.com\./)
  assert.doesNotMatch(r.stderr, /usage:/)
})

test('with no browser there is one line with the command to run', async () => {
  const dir = await site(PAGE)
  const empty = join(dir, 'no-browsers')
  await mkdir(empty)
  const r = await runOwn(dir, [], { env: { PLAYWRIGHT_BROWSERS_PATH: empty } })
  assert.equal(r.status, 2)
  const lines = r.stderr.trim().split('\n')
  assert.equal(lines.length, 1, r.stderr)
  assert.ok(lines[0].endsWith('npx playwright-core install chromium-headless-shell'), lines[0])
})
