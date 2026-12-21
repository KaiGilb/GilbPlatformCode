// scripts/cap-media.mjs — engine guard for the client-upload reality.
//
// Problem: a non-dev client uploads a large raw photo through the CMS. It lands raw
// in public/uploads/ and ships VERBATIM into the repo + deploy. @nuxt/image (_ipx)
// optimizes the SERVED variant, so the live page stays fast — but the raw original
// still bloats the repo on every upload.
//
// Fix: a build-time guard scoped to the CMS media folder (public/uploads/). It
// down-scales + re-encodes any raw upload over a max dimension / byte budget IN PLACE,
// BEFORE `nuxt generate` runs. The client's big upload therefore never breaks the
// publish, the committed asset stays small, and @nuxt/image still produces the
// AVIF/WebP responsive variants from the capped source.
//
// Wired as the first step of the `generate` script (see package.json):
//   "generate": "node scripts/cap-media.mjs && npm run og:gen && nuxt generate"
//
// Requires sharp (devDependency — a direct dep so the package manager resolves its platform binary).

import { readdir, stat, writeFile } from 'node:fs/promises'
import { join, extname } from 'node:path'
import sharp from 'sharp'

const MEDIA_DIR = 'public/uploads'   // the Sveltia media_folder
const MAX_EDGE = 2400                 // px — largest dimension a client photo needs for 2x retina
const MAX_BYTES = 400 * 1024          // 400 KB byte budget per raw asset after re-encode
const RASTER = new Set(['.jpg', '.jpeg', '.png', '.webp'])

async function capFile(path) {
  const { size } = await stat(path)
  const meta = await sharp(path).metadata()
  const tooBig = size > MAX_BYTES
  const tooWide = (meta.width ?? 0) > MAX_EDGE || (meta.height ?? 0) > MAX_EDGE
  if (!tooBig && !tooWide) return null

  const img = sharp(path).rotate() // honor EXIF orientation before stripping it
  if (tooWide) img.resize({ width: MAX_EDGE, height: MAX_EDGE, fit: 'inside', withoutEnlargement: true })

  // Re-encode to a sensible quality in the original raster format, in place.
  const ext = extname(path).toLowerCase()
  if (ext === '.png') img.png({ compressionLevel: 9, quality: 80 })
  else if (ext === '.webp') img.webp({ quality: 80 })
  else img.jpeg({ quality: 80, mozjpeg: true })

  const out = await img.toBuffer()
  await writeFile(path, out)
  return { from: size, to: out.length }
}

async function walk(dir) {
  let capped = 0
  for (const name of await readdir(dir)) {
    const path = join(dir, name)
    const s = await stat(path)
    if (s.isDirectory()) { capped += await walk(path); continue }
    if (!RASTER.has(extname(name).toLowerCase())) continue
    const r = await capFile(path)
    if (r) {
      capped++
      console.log(`cap-media: ${path}  ${(r.from / 1024).toFixed(0)}KB -> ${(r.to / 1024).toFixed(0)}KB`)
    }
  }
  return capped
}

// GUARD: the media folder may not exist yet on a fresh fork (no client upload yet).
// readdir on a missing dir throws ENOENT and would crash `npm run build`. Treat a
// missing/empty media folder as a clean no-op so the build never breaks.
async function main() {
  try {
    await stat(MEDIA_DIR)
  } catch (err) {
    if (err && err.code === 'ENOENT') {
      console.log(`cap-media: ${MEDIA_DIR}/ not present yet — nothing to cap (no-op).`)
      return
    }
    throw err
  }
  const n = await walk(MEDIA_DIR)
  console.log(`cap-media: capped ${n} oversized upload(s) under ${MEDIA_DIR}/`)
}

await main()
