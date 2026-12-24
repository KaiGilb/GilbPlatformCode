// The share card is drawn in the site's own heading font, also a variable .woff2, at its heading weight.
import { copyFileSync, mkdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { cardFonts, widthOf } from '../scripts/og/build.mjs'
import { fixtureTokens } from './fixtures/tokens'
import { scratch, SITE } from './helpers'

const root = scratch('card-own')
mkdirSync(join(root, 'public/fonts'), { recursive: true })
copyFileSync(join(SITE, 'test/fixtures/fonts/variable.woff2'), join(root, 'public/fonts/own.woff2'))
afterAll(() => rmSync(root, { recursive: true, force: true }))

const font = (more: object = {}) => ({ ...fixtureTokens.brand.font, heading: "'Own', serif", files: [{ family: 'Own', src: '/fonts/own.woff2', weight: '400 700' }], ...more })
const letter = (weight: number) => cardFonts(root, font({ headingWeight: weight })).title[0]!

describe('a variable .woff2 heading font', () => {
  it('is the first font of the card, with no note', () => {
    const found = cardFonts(root, font())
    expect(found.title).toHaveLength(3)
    expect(found.title[0].familyName).toContain('Familjen')
    expect(found.note).toBeUndefined()
  })
  it('is drawn at the weight asked for: other outlines, wider letters', () => {
    expect(letter(700).layout('a').glyphs[0].path.toSVG()).not.toBe(letter(400).layout('a').glyphs[0].path.toSVG())
    expect(widthOf([letter(700)], 'Hamburgefonts', 100)).toBeGreaterThan(widthOf([letter(400)], 'Hamburgefonts', 100) * 1.02)
    // Letters made of others (accents) come along.
    expect(letter(700).layout('Å é').glyphs.every((g: any) => typeof g.path.toSVG() === 'string')).toBe(true)
  })
  it('is used when the site has it slanted only', () => {
    const found = cardFonts(root, font({ files: [{ family: 'Own', src: '/fonts/own.woff2', weight: '400 700', style: 'italic' }] }))
    expect(found.title).toHaveLength(3)
  })
  it('says which font was used when the heading font has no file, and nothing for the computer\'s own', () => {
    const missing = cardFonts(root, font({ files: [] }))
    expect(missing.note).toContain('drawn in Inter, not Own: list an upright .woff2 or .ttf file of Own in brand.font.files')
    expect(missing.title).toHaveLength(2)
    expect(cardFonts(root, font({ heading: 'system-ui, sans-serif', files: [] })).note).toBeUndefined()
  })
})
