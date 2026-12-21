// OGCARD_GATE_01 — build-time gate: FAIL if any 16-bit PNG exists under public/.
//
// 16-bit PNGs render BLANK in several major social scrapers (Facebook, LinkedIn, iMessage) even
// though they preview fine in a browser. The machine's Q16 ImageMagick emits 16-bit PNGs by
// default, so a regenerated per-post card or a hand-added image can silently re-introduce one.
// This cheap mechanical gate is the backstop that catches it BEFORE deploy.
//
// Pure Node — NO ImageMagick / no npm deps. It reads the PNG IHDR bit-depth field (byte offset 24)
// directly, so it can never be silently skipped for lack of a tool, and runs everywhere (macOS dev,
// Linux CI, Cloudflare). Wired into `npm run build` / `npm run build` (after `og:gen`, before the
// static build) and into CI. It FAILS the build (exit 1); it does not auto-fix.
//
// Fix a flagged file: regenerate it 8-bit (per-post cards → `npm run og:gen`; default cards →
// `npm run og:default-cards`; a hand-added image → re-export/convert with `magick in.png -depth 8
// -colorspace sRGB out.png`).

import { readdirSync, statSync, openSync, readSync, closeSync, existsSync } from 'node:fs'
import { dirname, join, resolve, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url))
const REPO_ROOT = resolve(SCRIPT_DIR, '..', '..')

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
const IHDR_BIT_DEPTH_OFFSET = 24 // 8-byte sig + 4 length + 4 "IHDR" + 4 width + 4 height → bit depth

/** Return the PNG IHDR bit depth for a buffer, or null if the buffer is not a PNG. */
export function pngBitDepth(buf) {
  if (!Buffer.isBuffer(buf) || buf.length <= IHDR_BIT_DEPTH_OFFSET) return null
  if (!buf.subarray(0, 8).equals(PNG_SIGNATURE)) return null
  return buf[IHDR_BIT_DEPTH_OFFSET]
}

/** True iff the buffer is a 16-bit PNG (the defect this gate catches). */
export function isPng16bit(buf) {
  return pngBitDepth(buf) === 16
}

/** Read just the IHDR header of a PNG file and return its bit depth (null if not a PNG). */
export function pngFileBitDepth(filePath) {
  const fd = openSync(filePath, 'r')
  try {
    const head = Buffer.alloc(IHDR_BIT_DEPTH_OFFSET + 1)
    const n = readSync(fd, head, 0, head.length, 0)
    return pngBitDepth(head.subarray(0, n))
  } finally {
    closeSync(fd)
  }
}

function walkPng(dir, out = []) {
  if (!existsSync(dir)) return out
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry)
    const st = statSync(full)
    if (st.isDirectory()) walkPng(full, out)
    else if (st.isFile() && /\.png$/i.test(entry)) out.push(full)
  }
  return out
}

/** Return every 16-bit PNG under `dir` as { path, depth } (empty array = clean). */
export function find16bitPngs(dir) {
  const bad = []
  for (const file of walkPng(dir)) {
    const depth = pngFileBitDepth(file)
    if (depth === 16) bad.push({ path: file, depth })
  }
  return bad
}

// ─── CLI ────────────────────────────────────────────────────────────────────
const invokedDirectly = process.argv[1] && process.argv[1].endsWith('check-png-8bit.mjs')
if (invokedDirectly) {
  const target = process.argv[2] ? resolve(process.cwd(), process.argv[2]) : resolve(REPO_ROOT, 'public')
  if (!existsSync(target)) {
    process.stdout.write(`[og-8bit-gate] no directory at ${target} — nothing to check.\n`)
    process.exit(0)
  }
  const bad = find16bitPngs(target)
  const total = walkPng(target).length
  if (bad.length === 0) {
    process.stdout.write(`[og-8bit-gate] OK — ${total} PNG(s) under ${relative(process.cwd(), target) || target} are all 8-bit.\n`)
    process.exit(0)
  }
  process.stderr.write(`::error::[og-8bit-gate] OGCARD_GATE_01 FAIL — ${bad.length} 16-bit PNG(s) under public/ (render BLANK in FB/LinkedIn/iMessage):\n`)
  for (const b of bad) process.stderr.write(`  16-bit  ${relative(process.cwd(), b.path)}\n`)
  process.stderr.write('Fix: regenerate 8-bit (`npm run og:gen` / `npm run og:default-cards`) or `magick in.png -depth 8 -colorspace sRGB out.png`.\n')
  process.exit(1)
}
