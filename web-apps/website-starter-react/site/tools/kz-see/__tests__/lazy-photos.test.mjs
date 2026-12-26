import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { readPng, site, run, report, near } from './helpers.mjs'

const LAZY_PAGE = '<!doctype html><body style="margin:0"><div style="height:6000px;background:#fff"></div><img src="red.png" loading="lazy" width="300" height="200" style="display:block"><div style="height:800px"></div></body>'

test('lazy photo 6000px down is present in the full-page PNG', async () => {
  const r = run(await site(LAZY_PAGE))
  assert.equal(r.status, 0, r.stderr)
  const full = readPng(await readFile(join(r.out, 'root', '400x600-light-full.png')))
  assert.ok(full.height >= 7000)
  assert.ok(near(full.px(100, 6100), [255, 0, 0]), 'photo pixel should be red, got ' + full.px(100, 6100))
  assert.ok(near(full.px(350, 6100), [255, 255, 255]), 'right of the photo stays white')
  assert.equal((await report(r.out)).combos[0].brokenImages, 0)
})

test('a rendered image with a broken URL is reported as 1 broken image; exit code stays 0', async () => {
  const dir = await site('<!doctype html><body><img src="missing.png" width="100" height="50"><img src="red.png" width="30" height="20"></body>')
  const r = run(dir)
  assert.equal(r.status, 0, r.stderr)
  assert.equal((await report(r.out)).combos[0].brokenImages, 1)
  const md = await readFile(join(r.out, 'report.md'), 'utf8')
  const lines = md.split('\n')
  assert.match(lines.find((l) => l.startsWith('| route')), /\| broken images \|$/)
  assert.match(lines.find((l) => l.startsWith('| /')), /\| 1 \|$/)
})

test('a page that keeps growing on scroll ends within the 60-step cap', async () => {
  const dir = await site('<!doctype html><body style="margin:0"><div id="a" style="height:1000px"></div><script>addEventListener("scroll",()=>{const d=document.createElement("div");d.style.height="600px";document.body.appendChild(d)})</script></body>')
  const r = run(dir)
  assert.equal(r.status, 0, r.stderr)
  assert.ok(r.ms < 60000, `took ${r.ms} ms`)
  assert.ok((await report(r.out)).combos[0].full)
})

test('fold shot of a page scrolled with --scroll is the scrolled view, and the scroll is restored', async () => {
  const bands = '<!doctype html><body style="margin:0"><div style="height:300px;background:#00f"></div><div style="height:600px;background:#0f0"></div><div style="height:6000px;background:#00f"></div><img src="red.png" loading="lazy" width="300" height="200" style="display:block"></body>'
  const r = run(await site(bands), ['--scroll', '300'])
  assert.equal(r.status, 0, r.stderr)
  const fold = readPng(await readFile(join(r.out, 'root', '400x600-light-fold.png')))
  assert.ok(near(fold.px(10, 5), [0, 255, 0]), 'fold top is the green band (scrolled 300px), got ' + fold.px(10, 5))
  assert.ok(near(fold.px(10, 595), [0, 255, 0]))
  const full = readPng(await readFile(join(r.out, 'root', '400x600-light-full.png')))
  assert.ok(near(full.px(10, 5), [0, 0, 255]), 'full page starts at the top')
})

test('the full-page shot is taken with movement reduced; the fold shot keeps the movement', async () => {
  // A block that stands aside while movement is allowed, as a name that rises into view does.
  const page = '<!doctype html><style>body{margin:0}div{width:100px;height:100px;background:#f00}@media (prefers-reduced-motion:no-preference){div{margin-left:200px}}</style><div></div>'
  const r = run(await site(page))
  assert.equal(r.status, 0, r.stderr)
  const fold = readPng(await readFile(join(r.out, 'root', '400x600-light-fold.png')))
  const full = readPng(await readFile(join(r.out, 'root', '400x600-light-full.png')))
  assert.ok(near(fold.px(250, 50), [255, 0, 0]), 'fold keeps the movement, got ' + fold.px(250, 50))
  assert.ok(near(full.px(50, 50), [255, 0, 0]), 'full page is at rest, got ' + full.px(50, 50))
})
