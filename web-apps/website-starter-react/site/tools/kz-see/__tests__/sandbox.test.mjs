import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { chmod, cp, mkdir, mkdtemp, readdir, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { site, runOwn, processesOf, report, CLI } from './helpers.mjs'

const PAGE = '<!doctype html><html lang="en"><title>t</title><body><main><h1>Hello</h1></main></body></html>'
const FULL = ['--route', '/', '--route', '/about', '--sizes', '400x600,800x600', '--schemes', 'light,dark', '--dsf', '1']
const SMALL = ['--sizes', '400x600', '--schemes', 'light,dark', '--dsf', '1']
const ONE = { KZ_SEE_ONE_PROCESS: '1' }
const QUICK = ['--sizes', '400x600', '--schemes', 'light', '--dsf', '1', '--no-axe']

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
  const r = await runOwn(await site(STUCK['a script that loops for ever']), [...SMALL, '--no-axe', '--lighthouse', '--limit', '45', '--timeout', '3000'], { env: ONE })
  assert.ok(r.ms < 62000, `took ${r.ms} ms`)
  assert.equal(r.status, 3, r.stderr + r.stdout)
  const j = await report(r.out)
  assert.ok(['desktop', 'mobile'].every((p) => j.missing.some((m) => m.startsWith(`lighthouse / ${p}:`))), j.missing.join('\n'))
  assert.ok(j.lighthouse.runs?.some((x) => x.error && !x.error.startsWith('not run')), 'Lighthouse was never started: ' + j.missing.join('\n'))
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

test('one process refuses names that only look local', async () => {
  for (const address of ['http://localhost.example.com', 'http://localhostx.example', 'http://127.0.0.1.example.com', 'http://localhost@example.com', 'http://localhost:80@example.com']) {
    const r = await runOwn(address, QUICK, { env: ONE })
    assert.equal(r.status, 2, address)
    assert.match(r.stderr, /opens only pages on this computer/, address)
  }
})

test('report.md names the way used, and the results keep the order asked for', async () => {
  const dir = await site(PAGE)
  for (const [env, words] of [[{}, /^Browser: .*, the normal way$/m], [ONE, /^Browser: .*, one process \(KZ_SEE_ONE_PROCESS=1\)$/m]]) {
    const r = await runOwn(dir, ['--sizes', '400x600,500x600,600x600', '--schemes', 'light,dark', '--dsf', '1', '--no-axe'], { env })
    assert.match(await md(r.out), words)
    assert.deepEqual((await report(r.out)).combos.map((c) => `${c.width} ${c.scheme}`), ['400 light', '400 dark', '500 light', '500 dark', '600 light', '600 dark'])
  }
})

test('a wrong call prints the usage line', async () => {
  const r = await runOwn(await site(PAGE), ['--limit', 'x'])
  assert.equal(r.status, 2)
  assert.match(r.stderr, /usage:/)
})

test('a stuck page is given up at the limit, not only by the last guard', async () => {
  const r = await runOwn(await site('<!doctype html><body><script>for (;;) {}</script></body>'), [...QUICK, '--limit', '8', '--timeout', '30000'])
  assert.equal(r.status, 3)
  assert.match((await report(r.out)).combos[0].error, /took longer than/)
})

test('the last guard ends a run whose browser never gets ready', { skip: process.platform === 'win32' }, async () => {
  const dir = await site(PAGE)
  const { browsers } = JSON.parse(await readFile(new URL('../node_modules/playwright-core/browsers.json', import.meta.url), 'utf8'))
  const bin = join(dir, 'b', `chromium_headless_shell-${browsers.find((b) => b.name === 'chromium-headless-shell').revision}`, process.platform === 'darwin' ? 'chrome-headless-shell-mac-arm64' : 'chrome-headless-shell-linux64')
  await mkdir(bin, { recursive: true })
  await writeFile(join(bin, 'chrome-headless-shell'), '#!/bin/sh\nexec sleep 300\n')
  await chmod(join(bin, 'chrome-headless-shell'), 0o755)
  const r = await runOwn(dir, [...QUICK, '--limit', '1'], { env: { PLAYWRIGHT_BROWSERS_PATH: join(dir, 'b') } })
  assert.equal(r.status, 3, r.stderr)
  assert.match(await md(r.out), /INCOMPLETE: 1 of 1/)
  assert.deepEqual(processesOf(r.tmp), [])
})

test('a refused run leaves no report of an earlier good one', async () => {
  const good = await runOwn(await site(PAGE), QUICK)
  assert.equal(good.status, 0, good.stderr)
  assert.ok(existsSync(join(good.out, 'report.md')))
  const refused = await runOwn('https://example.com', ['--out', good.out], { env: ONE })
  assert.equal(refused.status, 2)
  for (const name of ['report.md', 'report.json']) assert.ok(!existsSync(join(good.out, name)), name)
})

test("a person's own report.md and report.json are left as they are", async () => {
  const out = await mkdtemp(join(tmpdir(), 'kzsee-own-'))
  const own = { 'report.md': '# My report\n', 'report.json': '{"tool":"mine"}\n' }
  for (const [name, text] of Object.entries(own)) await writeFile(join(out, name), text)
  const same = async () => { for (const [name, text] of Object.entries(own)) assert.equal(await readFile(join(out, name), 'utf8'), text, name) }
  const refuse = () => runOwn('https://example.com', ['--out', out], { env: ONE })

  assert.equal((await refuse()).status, 2)
  await same()
  const good = await runOwn(await site(PAGE), [...QUICK, '--out', out])
  assert.equal(good.status, 0, good.stderr)
  await same()
  assert.match(await readFile(join(out, 'kz-see-report.md'), 'utf8'), /^# kz-see report\n/)
  assert.equal(JSON.parse(await readFile(join(out, 'kz-see-report.json'), 'utf8')).tool, 'kz-see')
  assert.match(good.stderr, /did not write.*kz-see-report\.md and kz-see-report\.json/)
  // under the other name too, the tool's own old report does not stay
  await refuse()
  for (const name of ['kz-see-report.md', 'kz-see-report.json']) assert.ok(!existsSync(join(out, name)), name)
  await same()
})

test('one file of another hand moves both halves of the report', async () => {
  const dir = await site(PAGE)
  for (const [theirs, free, text] of [['report.md', 'report.json', 'notes\n'], ['report.json', 'report.md', 'not json\n']]) {
    const out = await mkdtemp(join(tmpdir(), 'kzsee-own-'))
    await writeFile(join(out, theirs), text)
    const r = await runOwn(dir, [...QUICK, '--out', out])
    assert.equal(r.status, 0, r.stderr)
    assert.equal(await readFile(join(out, theirs), 'utf8'), text)
    assert.ok(!existsSync(join(out, free)), free)
    for (const name of ['kz-see-report.md', 'kz-see-report.json']) assert.ok(existsSync(join(out, name)), name)
  }
})

test('a page that is not there is not checked: the run says so', async () => {
  const r = await runOwn(await site(PAGE), ['--route', '/nothere', '--sizes', '400x600', '--schemes', 'light', '--dsf', '1'])
  assert.equal(r.status, 3, r.stderr)
  const text = await md(r.out)
  assert.match(text, /INCOMPLETE: 2 of 2/)
  assert.doesNotMatch(text, /--limit/)
  const j = await report(r.out)
  assert.deepEqual(j.missing, ['/nothere 400x600 light: the page answered 404', 'axe /nothere light: the page answered 404'])
  assert.ok(existsSync(j.combos[0].full))
})

// a "Chrome" that never gets ready: the first run fails for that, the second is not started for lack of time
test('each missing Lighthouse run keeps its own reason, and the report says how to get more time', { skip: process.platform === 'win32' }, async () => {
  const dir = await site(PAGE)
  const deaf = join(dir, 'deaf.sh')
  await writeFile(deaf, '#!/bin/sh\nexec sleep 61\n')
  await chmod(deaf, 0o755)
  const r = await runOwn(dir, [...QUICK, '--lighthouse', '--limit', '15'], { env: { KZ_SEE_LH_CHROME_PATH: deaf } })
  assert.equal(r.status, 3, r.stderr)
  const [desktop, mobile] = (await report(r.out)).missing
  assert.doesNotMatch(desktop, /not run/)
  assert.match(mobile, /^lighthouse \/ mobile: not run: the time limit of 15 s was reached$/)
  assert.match(await md(r.out), /\nCheck fewer pages at a time, or give more time with --limit <seconds>\.\n/)
})

test('without npm ci there is one line with the command to run', async () => {
  const copy = await realpath(await mkdtemp(join(tmpdir(), 'kzsee-bare-')))
  for (const name of ['kz-see.mjs', 'lib']) await cp(join(CLI, '..', name), join(copy, name), { recursive: true })
  const r = await runOwn(await site(PAGE), [], { cli: join(copy, 'kz-see.mjs') })
  assert.equal(r.status, 2)
  assert.equal(r.stderr, `kz-see: its packages are not installed. Run once: cd "${copy}" && npm ci\n`)
  // another fault is told as it is, not as this one
  await symlink(join(CLI, '..', 'node_modules'), join(copy, 'node_modules'), 'junction')
  await rm(join(copy, 'lib', 'lighthouse.mjs'))
  const other = await runOwn(await site(PAGE), [], { cli: join(copy, 'kz-see.mjs') })
  assert.equal(other.status, 2)
  assert.match(other.stderr, /Cannot find module .*lighthouse\.mjs/)
  assert.doesNotMatch(other.stderr, /not installed/)
})

test('one process closes each browser when its picture is done', { skip: process.platform === 'win32' }, async () => {
  const dir = await site(PAGE)
  const tmp = await mkdtemp(join(tmpdir(), 'kzsee-count-'))
  const child = spawn(process.execPath, [CLI, dir, '--out', join(tmp, 'out'), '--sizes', '300x500,400x500,500x500,600x500,700x500,800x500', '--schemes', 'light,dark', '--dsf', '1', '--no-axe'], { env: { ...process.env, ...ONE, TMPDIR: tmp }, stdio: 'ignore' })
  let most = 0
  const count = setInterval(() => { most = Math.max(most, processesOf(tmp).filter((l) => l.includes('--single-process')).length) }, 50)
  const status = await new Promise((done) => child.on('exit', done))
  clearInterval(count)
  assert.equal(status, 0)
  assert.ok(most >= 1 && most <= 3, `${most} browsers at once`)
})
