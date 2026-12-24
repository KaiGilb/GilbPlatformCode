import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import sharp from 'sharp'
import { cutOut, run } from '../cut-out.mjs'

const GROUND = [232, 190, 60]
const rgb = (c) => `rgb(${c.join(',')})`
const picture = (body) => sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="400" height="400"><rect width="400" height="400" fill="${rgb(GROUND)}"/>${body}</svg>`)).png().toBuffer()
/** A blue disc with a spot in the ground's colour, a shadow of 60% light beside it. */
const disc = () => picture(`<ellipse cx="240" cy="250" rx="90" ry="70" fill="${rgb(GROUND.map((v) => Math.round(v * 0.6)))}"/>
  <circle cx="180" cy="190" r="80" fill="rgb(30,60,150)"/><circle cx="180" cy="190" r="25" fill="rgb(228,186,70)"/>`)

/** The pixel at a place of the picture as it was, after the trim. */
function reader(cut, left, top) {
  return (x, y) => [...cut.data.subarray(((y - top) * cut.width + (x - left)) * 4, ((y - top) * cut.width + (x - left)) * 4 + 4)]
}
/** The trim's corner: the object starts at 100, 110 and the margin is 3% of its longer side. */
const corner = (cut) => {
  const margin = Math.round(Math.max(330 - 100, 320 - 110) * 0.03)
  return reader(cut, 100 - margin, 110 - margin)
}

test('the ground goes, the object and the colours like the ground inside it stay', async () => {
  const cut = await cutOut(await disc())
  const at = corner(cut)
  assert.ok(cut.width < 280 && cut.height < 260, 'trimmed to the object')
  assert.equal(at(100, 112)[3], 0, 'bare ground')
  assert.deepEqual(at(130, 190).slice(3), [255])
  assert.equal(at(180, 190)[3], 255, 'the spot inside the object')
})

test('keep turns the shadow into see-through black; drop removes it', async () => {
  const keep = corner(await cutOut(await disc()))(290, 260)
  assert.deepEqual(keep.slice(0, 3), [0, 0, 0])
  assert.ok(Math.abs(keep[3] / 255 - 0.38) < 0.06, `40% darker, was ${keep[3] / 255}`)
  const dropped = await cutOut(await disc(), { shadow: 'drop' })
  assert.ok(dropped.width < 180, 'trimmed to the disc alone')
})

test('no rim of the old ground stays on the outline', async () => {
  const cut = await cutOut(await disc(), { shadow: 'drop' })
  let worst = -255
  for (let i = 0; i < cut.data.length; i += 4) {
    const [r, g, b, a] = cut.data.subarray(i, i + 4)
    const edge = Math.hypot((i / 4) % cut.width - cut.width / 2, Math.floor(i / 4 / cut.width) - cut.height / 2)
    if (a > 60 && edge > 60) worst = Math.max(worst, Math.min(r, g) - b)
  }
  assert.ok(worst < 0, `the outline is blue all round, was ${worst} towards the ground`)
})

test('ground seen through a handle goes too', async () => {
  const cut = await cutOut(await picture('<circle cx="200" cy="200" r="90" fill="none" stroke="rgb(30,60,150)" stroke-width="40"/>'))
  assert.equal(cut.data[(Math.floor(cut.height / 2) * cut.width + Math.floor(cut.width / 2)) * 4 + 3], 0)
})

test('it stops with one sentence and writes nothing when it cannot cut', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'cut-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  mkdirSync(join(root, 'pictures'))
  const tiles = Array.from({ length: 64 }, (_, i) => `<rect x="${(i % 8) * 50}" y="${Math.floor(i / 8) * 50}" width="50" height="50" fill="hsl(${(i * 47) % 360},60%,${30 + ((i * 13) % 40)}%)"/>`).join('')
  await sharp(await picture(tiles)).toFile(join(root, 'pictures/busy.png'))
  await sharp(await picture('<path d="M0 100 H400 V300 H0 Z" fill="rgb(30,60,150)"/><rect x="100" y="0" width="200" height="200" fill="rgb(30,60,150)"/>')).toFile(join(root, 'pictures/big.png'))
  await assert.rejects(run(['busy.png'], root), /^CutError|not flat/)
  await assert.rejects(run(['big.png'], root), /three or more edges/)
  await assert.rejects(run(['missing.png'], root), /no picture/)
  await assert.rejects(run(['big.png', '--shadow', 'soft'], root), /Use:/)
  assert.equal(existsSync(join(root, 'pictures/busy-cut.webp')) || existsSync(join(root, 'pictures/big-cut.webp')), false)
})

test('it writes <name>-cut.webp with a transparent ground', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'cut-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  mkdirSync(join(root, 'pictures'))
  await sharp(await disc()).toFile(join(root, 'pictures/disc.png'))
  const { target } = await run(['pictures/disc.png'], root)
  assert.equal(target, 'disc-cut.webp')
  assert.equal((await sharp(join(root, 'pictures', target)).metadata()).hasAlpha, true)
})
