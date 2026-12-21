import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import sharp from 'sharp'
import { isNuxtImageSizes } from '../sizes.mjs'
import { findTinyImages, imageUrls, sourcePath } from '../check-dist-images.mjs'

async function fixture(srcsetUrl) {
  const root = mkdtempSync(join(tmpdir(), 'imgcheck-'))
  const dist = join(root, 'dist'), pub = join(root, 'public')
  mkdirSync(join(pub, 'uploads'), { recursive: true })
  mkdirSync(join(dist, '_ipx', 'w_2&q_80', 'uploads'), { recursive: true })
  mkdirSync(join(dist, '_ipx', 'w_800&q_80', 'uploads'), { recursive: true })
  mkdirSync(join(dist, 'about'), { recursive: true })
  const mk = (w, f) => sharp({ create: { width: w, height: w, channels: 3, background: '#789' } }).jpeg().toFile(f)
  await mk(2000, join(pub, 'uploads', 'p.jpg'))
  await mk(2, join(dist, '_ipx', 'w_2&q_80', 'uploads', 'p.jpg'))
  await mk(800, join(dist, '_ipx', 'w_800&q_80', 'uploads', 'p.jpg'))
  writeFileSync(join(dist, 'about', 'index.html'), `<html><body><img src="${srcsetUrl}" alt="x"></body></html>`)
  return { distDir: dist, publicDir: pub }
}

test('guard fails on a 2 px image whose source is 2000 px, naming page and image', async () => {
  const r = await findTinyImages(await fixture('/_ipx/w_2&amp;q_80/uploads/p.jpg'))
  assert.equal(r.length, 1)
  assert.equal(r[0].page, '/about')
  assert.equal(r[0].source, 'uploads/p.jpg')
  assert.equal(r[0].width, 2)
})

test('guard passes on an 800 px image', async () => {
  assert.deepEqual(await findTinyImages(await fixture('/_ipx/w_800&amp;q_80/uploads/p.jpg')), [])
})

test('helpers', () => {
  assert.deepEqual(imageUrls('<source srcset="/a.jpg 1x, /b.jpg 2x"><img src="https://x/y.jpg">').sort(), ['/a.jpg', '/b.jpg'])
  assert.equal(sourcePath('/_ipx/w_2&q_80/uploads/p.jpg'), 'uploads/p.jpg')
})

test('sizes syntax: only breakpoint:size pairs are valid for @nuxt/image', () => {
  for (const ok of ['sm:100vw md:50vw lg:800px', 'sm:100vw', 'xl:640', undefined]) assert.equal(isNuxtImageSizes(ok), true, String(ok))
  for (const bad of ['100vw', '(max-width: 768px) 100vw, 50vw', '50vw', 'sm:100vw 50vw']) assert.equal(isNuxtImageSizes(bad), false, bad)
})
