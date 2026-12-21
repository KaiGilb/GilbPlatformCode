#!/usr/bin/env node
// IMGSIZE_GATE_01 — fail `npm run build` when a page points at a local raster image that was
// shrunk to a few pixels. Cause it catches: @nuxt/image reads `sizes="100vw"` as 1 px
// (see scripts/images/sizes.mjs). Runs after `nuxt generate`, on dist/.
//
// Rule: an <img>/<source> src/srcset URL that resolves to a local raster file under
// MIN_WIDTH px wide, whose source file (public/ or dist/) is wider, is an error.
// Tiny sources (icons, 1x1 pixels) are fine: the source must be larger.

import { readdirSync, readFileSync, existsSync, statSync } from 'node:fs'
import { join, relative, resolve, extname } from 'node:path'
import { fileURLToPath } from 'node:url'
import sharp from 'sharp'

export const MIN_WIDTH = 16
const RASTER = new Set(['.jpg', '.jpeg', '.png', '.webp', '.avif', '.gif'])

function* htmlFiles(dir) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name)
    if (statSync(p).isDirectory()) yield* htmlFiles(p)
    else if (name.endsWith('.html')) yield p
  }
}

const decode = (s) => s.replace(/&amp;/g, '&').replace(/&#38;/g, '&')

// Every local URL named by src / srcset of every <img> and <source> in the html.
export function imageUrls(html) {
  const urls = new Set()
  for (const m of html.matchAll(/<(?:img|source)\b[^>]*>/gi)) {
    for (const a of m[0].matchAll(/\b(src|srcset)="([^"]*)"/gi)) {
      const parts = a[1].toLowerCase() === 'srcset' ? a[2].split(',') : [a[2]]
      for (const part of parts) {
        const u = decode(part.trim().split(/\s+/)[0] || '')
        if (u.startsWith('/') && !u.startsWith('//')) urls.add(u.split('#')[0])
      }
    }
  }
  return [...urls]
}

// "/_ipx/w_2&q_80/uploads/a.jpg?x" -> "uploads/a.jpg"; "/uploads/a.jpg" -> "uploads/a.jpg"
export function sourcePath(url) {
  let p = url.split('?')[0]
  const ipx = p.match(/^\/_ipx\/[^/]*\/(.+)$/)
  if (ipx) p = ipx[1]
  try { p = decodeURIComponent(p) } catch { /* keep as is */ }
  return p.replace(/^\/+/, '')
}

async function widthOf(file) {
  try { return (await sharp(file).metadata()).width ?? null } catch { return null }
}

// Returns [{ page, url, width, sourceWidth, source }] for every offending reference.
export async function findTinyImages({ distDir, publicDir }) {
  const out = []
  const cache = new Map()
  const cachedWidth = async (f) => {
    if (!cache.has(f)) cache.set(f, existsSync(f) && RASTER.has(extname(f).toLowerCase()) ? await widthOf(f) : null)
    return cache.get(f)
  }
  for (const file of htmlFiles(distDir)) {
    const page = '/' + relative(distDir, file).replace(/index\.html$/, '').replace(/\.html$/, '').replace(/\/$/, '')
    for (const url of imageUrls(readFileSync(file, 'utf8'))) {
      const rel = sourcePath(url)
      if (!RASTER.has(extname(rel).toLowerCase())) continue
      const emitted = await cachedWidth(join(distDir, decode(url).split('?')[0]))
      if (emitted === null || emitted >= MIN_WIDTH) continue
      const srcFile = [join(publicDir, rel), join(distDir, rel)].find((f) => existsSync(f))
      const sourceWidth = srcFile ? await cachedWidth(srcFile) : null
      if (sourceWidth !== null && sourceWidth > emitted) {
        out.push({ page: page || '/', url, width: emitted, sourceWidth, source: rel })
      }
    }
  }
  return out
}

export function describe(problems) {
  const lines = problems.map(
    (p) => `  page ${p.page}: image "${p.source}" comes out ${p.width}px wide (the file is ${p.sourceWidth}px). Emitted: ${p.url}`,
  )
  return [
    `IMGSIZE_GATE_01: ${problems.length} image reference(s) were shrunk to under ${MIN_WIDTH}px:`,
    ...lines,
    'Likely cause: a standard-HTML sizes value ("100vw", "(max-width: 768px) 100vw, 50vw"). @nuxt/image needs "sm:100vw md:50vw lg:800px", or no sizes. See AGENTS.md section 8.2.',
  ].join('\n')
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const root = resolve(fileURLToPath(import.meta.url), '..', '..', '..')
  const distDir = resolve(process.argv[2] || join(root, 'dist'))
  const publicDir = resolve(process.argv[3] || join(root, 'public'))
  if (!existsSync(distDir)) {
    console.error(`IMGSIZE_GATE_01: no ${distDir}; run it after nuxt generate`)
    process.exit(2)
  }
  const problems = await findTinyImages({ distDir, publicDir })
  if (problems.length) {
    console.error(describe(problems))
    process.exit(1)
  }
  console.log('IMGSIZE_GATE_01: ok, no local image was shrunk under ' + MIN_WIDTH + 'px')
}
