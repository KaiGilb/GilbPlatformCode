// A variable .woff2 heading face cannot be made into one weight by fontkit: the share card is drawn without it.
import { describe, expect, it, vi } from 'vitest'
import { cardFonts } from '../scripts/og/build.mjs'
import { fixtureTokens } from './fixtures/tokens'
import { SITE } from './helpers'

const broken = {
  variationAxes: { wght: {} },
  getVariation: () => ({
    hasGlyphForCodePoint: () => {
      throw new TypeError("Cannot read properties of undefined (reading 'tables')")
    },
  }),
}
vi.mock('fontkit', () => ({
  openSync: (file: string) => (file.endsWith('own.woff2') ? broken : { variationAxes: {}, hasGlyphForCodePoint: () => true }),
}))

describe('share card fonts', () => {
  it('leave out a variable face that cannot be drawn', () => {
    const font = { ...fixtureTokens.brand.font, heading: "'Own', serif", files: [{ family: 'Own', src: '/fonts/own.woff2', weight: '100 900' }] }
    const { title } = cardFonts(SITE, font)
    expect(title).toHaveLength(2)
    expect(title).not.toContain(undefined)
  })
})
