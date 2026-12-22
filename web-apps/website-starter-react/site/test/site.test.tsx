import { readdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { renderToStaticMarkup } from 'react-dom/server'
import sharp from 'sharp'
import { afterAll, describe, expect, it } from 'vitest'
import tokens from '../design-tokens.json'
import { withSlash } from '../app/lib'
import { Island } from '../app/parts/Island'
import { OtherWays } from '../app/parts/OtherWays'
import { Picture } from '../app/parts/Picture'
import { checkPalette } from '../scripts/contrast-check.mjs'
import { listPages } from '../scripts/lib/pages.mjs'
import { buildPictures, widthsFor } from '../scripts/pictures/build.mjs'
import { tokensCss } from '../scripts/tokens.mjs'
import { scratch, writeFiles } from './helpers'

const folders: string[] = []
const folder = (name: string) => {
  const dir = scratch(name)
  folders.push(dir)
  return dir
}
afterAll(() => folders.forEach((f) => rmSync(f, { recursive: true, force: true })))

describe('links and pages', () => {
  it('adds the closing slash to addresses inside the site only', () => {
    expect(withSlash('/about')).toBe('/about/')
    expect(withSlash('/about#a')).toBe('/about/#a')
    expect(withSlash('/a?b=1')).toBe('/a/?b=1')
    for (const same of ['/', '/logo.svg', '#main', 'https://a.test/x', '//a.test', 'mailto:a@site.test']) expect(withSlash(same)).toBe(same)
  })
  it('makes one page per content file', () => {
    const dir = folder('pages')
    writeFiles(dir, { 'index.mdx': '', 'about.md': '', 'services/index.mdx': '', 'services/one.md': '', '_draft.md': '' })
    expect(listPages(dir).map((p) => p.route)).toEqual(['/about/', '/', '/services/', '/services/one/'])
    writeFiles(dir, { 'about/index.md': '' })
    expect(() => listPages(dir)).toThrow('Two files')
  })
})

describe('tokens', () => {
  it('writes theme, dark mode and part variables', () => {
    const css = tokensCss(tokens)
    expect(css).toContain('--color-brand-bg: var(--brand-bg)')
    expect(css).toContain('prefers-color-scheme: dark')
    expect(css).toContain('--site-block-accent: var(--brand-primary)')
    expect(() => tokensCss({ brand: { ...tokens.brand, color: { ...tokens.brand.color, bg: 'white' } } })).toThrow('color.bg')
  })
  it('fails a palette that cannot be read', () => {
    expect(checkPalette(tokens.brand.color).failures).toEqual([])
    expect(checkPalette({ ...tokens.brand.color, fg: '#eeeeee' }).failures.length).toBeGreaterThan(0)
  })
})

describe('pictures', () => {
  it('never enlarges', () => {
    expect(widthsFor(2600)).toEqual([480, 800, 1200, 1600, 2000])
    expect(widthsFor(1000)).toEqual([480, 800, 1000])
    expect(widthsFor(300)).toEqual([300])
  })
  it('makes the files once, with hashed names', async () => {
    const root = folder('pictures')
    const source = await sharp({ create: { width: 900, height: 600, channels: 3, background: '#336699' } }).png().toBuffer()
    writeFiles(root, { 'pictures/blue.png': source })
    expect((await buildPictures(root)).made).toBe(7)
    expect((await buildPictures(root)).made).toBe(0)
    const names = readdirSync(join(root, 'public/_img'))
    expect(names.every((n) => /^blue-\d+-[0-9a-f]{8}\.(avif|webp|jpg)$/.test(n))).toBe(true)
    rmSync(join(root, 'pictures/blue.png'))
    await buildPictures(root)
    expect(readdirSync(join(root, 'public/_img'))).toEqual([])
  })
  it('draws size, colour, formats and loading', () => {
    const late = renderToStaticMarkup(<Picture src="sample-hills.jpg" alt="Hills" />)
    expect(late).toMatch(/type="image\/avif".*type="image\/webp"/)
    expect(late).toContain('width="2000" height="1333"')
    expect(late).toContain('background-color:#')
    expect(late).toContain('loading="lazy"')
    const first = renderToStaticMarkup(<Picture src="sample-hills.jpg" alt="" priority />)
    expect(first).toContain('loading="eager"')
    expect(first).toMatch(/fetchpriority="high"/i)
  })
  it('names the file when the picture is unknown or has no alt', () => {
    expect(() => renderToStaticMarkup(<Picture src="none.jpg" alt="x" />)).toThrow('"none.jpg"')
    expect(() => renderToStaticMarkup(<Picture {...({ src: 'sample-hills.jpg' } as { src: string; alt: string })} />)).toThrow('"sample-hills.jpg" has no alt')
  })
})

describe('islands', () => {
  it('refuses unknown names and props that are not plain data', () => {
    expect(() => renderToStaticMarkup(<Island name="none" />)).toThrow()
    expect(() => renderToStaticMarkup(<Island name="x" props={{ onPick: () => 1 }} />)).toThrow('not plain data')
  })
})

describe('another way to reach the owner', () => {
  it('is shown only when filled in', () => {
    expect(renderToStaticMarkup(<OtherWays email="" phone="" />)).toBe('')
    const both = renderToStaticMarkup(<OtherWays email="a@site.test" phone="+47 00 00 00 00" />)
    expect(both).toContain('href="mailto:a@site.test"')
    expect(both).toContain('href="tel:+4700000000"')
  })
})
