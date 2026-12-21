// OGCARD_GATE_01 gate — unit tests.
//
// Proves the 16-bit-PNG detector (pure Node, no ImageMagick) catches a 16-bit PNG and passes an
// 8-bit one, using hand-crafted IHDR bytes so the test is deterministic and dependency-free. Also
// exercises the directory sweep on isolated tmp dirs (the live public/ tree is never touched).

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  pngBitDepth,
  isPng16bit,
  pngFileBitDepth,
  find16bitPngs,
} from '../check-png-8bit.mjs'

const PNG_SIG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]

// Minimal valid-enough PNG head: 8-byte signature + IHDR length/type + 13-byte IHDR
// (width, height, bit depth, colour type, compression, filter, interlace). Only the bytes the
// gate reads (signature + bit depth at offset 24) need to be real.
function pngHead(bitDepth: number): Buffer {
  return Buffer.from([
    ...PNG_SIG,
    0x00, 0x00, 0x00, 0x0d, // IHDR length = 13
    0x49, 0x48, 0x44, 0x52, // "IHDR"
    0x00, 0x00, 0x04, 0xb0, // width 1200
    0x00, 0x00, 0x02, 0x76, // height 630
    bitDepth, // offset 24 — bit depth
    0x02, 0x00, 0x00, 0x00, // colour type, compression, filter, interlace
  ])
}

test('gate: pngBitDepth reads IHDR bit depth', () => {
  assert.equal(pngBitDepth(pngHead(8)), 8)
  assert.equal(pngBitDepth(pngHead(16)), 16)
})

test('gate: pngBitDepth returns null for a non-PNG buffer', () => {
  assert.equal(pngBitDepth(Buffer.from('not a png at all, really')), null)
  assert.equal(pngBitDepth(Buffer.from([0x89, 0x50])), null) // too short
})

test('gate: isPng16bit is true only for 16-bit', () => {
  assert.equal(isPng16bit(pngHead(16)), true)
  assert.equal(isPng16bit(pngHead(8)), false)
})

test('gate: pngFileBitDepth reads the header off disk', () => {
  const dir = mkdtempSync(join(tmpdir(), 'og-gate-'))
  const f8 = join(dir, 'eight.png')
  const f16 = join(dir, 'sixteen.png')
  writeFileSync(f8, pngHead(8))
  writeFileSync(f16, pngHead(16))
  assert.equal(pngFileBitDepth(f8), 8)
  assert.equal(pngFileBitDepth(f16), 16)
})

test('gate: find16bitPngs flags ONLY the 16-bit PNG (recursively)', () => {
  const dir = mkdtempSync(join(tmpdir(), 'og-gate-'))
  mkdirSync(join(dir, 'og'), { recursive: true })
  writeFileSync(join(dir, 'og-card.png'), pngHead(8))
  writeFileSync(join(dir, 'og', 'nested-good.png'), pngHead(8))
  const bad = join(dir, 'og', 'nested-bad.png')
  writeFileSync(bad, pngHead(16))

  const flagged = find16bitPngs(dir)
  assert.equal(flagged.length, 1, 'exactly one 16-bit PNG expected')
  assert.equal(flagged[0].path, bad)
  assert.equal(flagged[0].depth, 16)
})

test('gate: find16bitPngs on an all-8-bit tree returns empty', () => {
  const dir = mkdtempSync(join(tmpdir(), 'og-gate-'))
  writeFileSync(join(dir, 'a.png'), pngHead(8))
  writeFileSync(join(dir, 'b.png'), pngHead(8))
  assert.deepEqual(find16bitPngs(dir), [])
})
