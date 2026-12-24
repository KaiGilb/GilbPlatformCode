import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { after, test } from 'node:test'
import sharp from 'sharp'
import { groundColor, report } from '../ground-color.mjs'

const dir = mkdtempSync(join(import.meta.dirname, '.ground-'))
after(() => rmSync(dir, { recursive: true, force: true }))

const picture = async (name, layers, channels = 3, background = '#d8c3a5') => {
  const file = join(dir, name)
  await sharp({ create: { width: 300, height: 200, channels, background } }).composite(layers).png().toFile(file)
  return file
}
const block = (left, top, width, height) => ({ input: { create: { width, height, channels: 3, background: '#202020' } }, left, top })

test('a flat ground around an object is even, and its colour is given', async () => {
  const found = await groundColor(await picture('even.png', [block(100, 60, 80, 80)]))
  assert.equal(found.color, '#d8c3a5')
  assert.match(report('even.png', found), /#d8c3a5 .*even: safe on a field of this colour$/)
})

test('an object that reaches a side is named', async () => {
  const found = await groundColor(await picture('left.png', [block(0, 60, 60, 80)]))
  assert.equal(found.color, '#d8c3a5')
  assert.ok(found.sides.left > 5 && found.sides.right < 1)
  assert.match(report('left.png', found), /uneven on the left: an edge will show$/)
})

test('see-through edges have no ground', async () => {
  const found = await groundColor(await picture('cut.png', [block(100, 60, 80, 80)], 4, { r: 0, g: 0, b: 0, alpha: 0 }))
  assert.match(report('cut.png', found), /see-through/)
})
