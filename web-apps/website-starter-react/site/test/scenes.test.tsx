// The large scene parts: offered by name and by import, drawn with the site's own pictures and links,
// with their styles and, only where a part needs one, its script.
import { existsSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { parse } from 'node-html-parser'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { BentoPanels, cover, HorizonCover, NameEndingFooter, sceneComponents } from '../app/parts/scenes'
import { LangContext } from '../app/words'
import { build, fixtureSite } from './fixtures/site'
import { SITE, writeFiles } from './helpers'

// One main language for the links below, whatever yours is.
vi.mock('../site.config', async () => await import('./fixtures/site.config'))

const names = Object.keys(sceneComponents)
const slug = (name: string) => name.replace(/\B[A-Z]/g, '-$&').toLowerCase()
const SCRIPTED = ['cut-shelf', 'labelled-picture', 'scene-slides', 'show-list', 'slow-strip', 'sticky-split']

describe('the scene parts', () => {
  it('are each installed from vendor/ under their own name', () => {
    const { dependencies } = JSON.parse(readFileSync(join(SITE, 'package.json'), 'utf8'))
    for (const name of names) {
      const at = dependencies[`@kaigilb/gilbwebsitecode-react-${slug(name)}`]
      expect(at, name).toMatch(/^file:vendor\//)
      expect(existsSync(join(SITE, at.slice(5))), at).toBe(true)
      expect(existsSync(join(SITE, at.slice(5), '../SOURCE')), name).toBe(true)
    }
  })
  it('have a script file exactly when the part marks itself for one', () => {
    expect(names.map(slug).filter((n) => existsSync(join(SITE, `app/enhance/${n}.ts`))).sort()).toEqual(SCRIPTED)
  })
  it('write their links with the slash and in the language of the page', () => {
    const page = renderToStaticMarkup(
      <LangContext value="nb">
        <HorizonCover title="Hei" ctaLabel="Skriv" />
        <BentoPanels panels={[{ title: 'Om', to: '/about' }, { title: 'Ute', to: 'https://else.example/x' }]} />
      </LangContext>,
    )
    expect(page).toContain('href="/nb/contact/"')
    expect(page).toContain('href="/nb/about/"')
    expect(page).toContain('href="https://else.example/x"')
  })
  it('end a page with the name as its footer, with every link the usual footer has', () => {
    const page = parse(
      renderToStaticMarkup(
        <LangContext value="nb">
          <NameEndingFooter
            brandName="Tin Spoon"
            links={[{ label: 'Menu', href: '/nb/menu/' }, { label: 'Feed', href: '/nb/blog/rss.xml', external: true }]}
            legal={[{ label: 'Privacy', href: '/nb/privacy/' }]}
            contact={{ email: 'hello@example.com', phone: '+47 900 00 000' }}
            contactHeading="Kontakt"
            facts={[{ label: 'Where', lines: ['Mill Street'] }]}
          />
        </LangContext>,
      ),
    )
    expect(page.querySelectorAll('footer')).toHaveLength(1)
    expect(page.querySelectorAll('a').map((a) => a.getAttribute('href'))).toEqual(['mailto:hello@example.com', 'tel:+4790000000', '/nb/menu/', '/nb/blog/rss.xml', '/nb/privacy/'])
    expect(page.querySelectorAll('.gw-ending-label').map((e) => e.text)).toEqual(['Where', 'Kontakt'])
    expect(page.querySelector('.gw-ending-name')!.text).toContain('Tin')
  })
  it('size a picture that fills a box by the side that decides', () => {
    expect(cover('50vw', '80vh', 1.5)).toBe('max(50vw, calc(80vh * 1.5))')
  })
})

const PAGE = `---
title: Every scene
description: A page with every large scene part on it.
---

<HorizonCover title="One long quiet day" layers={[{ image: 'fixture-wide.jpg', height: 0.4 }, { image: 'fixture-wide.jpg' }]} ctaLabel="Home" ctaTo="/index-two" />

<SceneSlides scenes={[{ title: 'First', image: 'fixture-wide.jpg', linkLabel: 'Go', linkTo: '/' }, { title: 'Second', image: 'fixture-tall.jpg', fit: 'contain' }]} />

<PictureMosaic heading="Mosaic" tiles={[{ title: 'Lead', image: 'fixture-wide.jpg', to: '/' }, { image: 'fixture-tall.jpg', imageAlt: 'Tall' }, { title: 'Words', body: 'Only words here.' }]} />

<LabelledPicture heading="Parts" image="fixture-wide.jpg" imageAlt="A thing" points={[{ name: 'One', text: 'The first.', x: 20, y: 20 }, { name: 'Two', text: 'The second.', x: 50, y: 50 }, { name: 'Three', text: 'The third.', x: 80, y: 80 }]} />

<StickySplit title="Steps" points={[{ title: 'Pick', body: 'Pick a thing.', image: 'fixture-wide.jpg' }, { title: 'Pack', image: 'fixture-tall.jpg', frame: 'phone' }, { title: 'Send', image: 'fixture-wide.jpg', frame: 'none' }]} />

<BentoPanels title="Panels" panels={[{ title: 'A', image: 'fixture-wide.jpg', place: 'fill' }, { title: 'B', image: 'fixture-tall.jpg' }, { title: 'C', to: '/' }, { title: 'D' }]} />

<PicturePairs pictures={[{ image: 'fixture-wide.jpg', imageAlt: 'Wide' }, { image: 'fixture-tall.jpg', caption: 'Near.' }]} />

<PicturePairs look="plate" pictures={[{ image: 'fixture-wide.jpg' }]} />

<ShowList heading="Names" items={[{ name: 'Alpha', image: 'fixture-wide.jpg', to: '/' }, { name: 'Beta', image: 'fixture-tall.jpg' }, { name: 'Gamma' }, { name: 'Delta' }]} />

<BigWords text="A short paragraph with one tiny picture in its first line." image="fixture-wide.jpg" />

<FixtureWords />

<CutShelf title="Shelf" items={[{ title: 'Loaf', image: 'fixture-tall.jpg', to: '/' }, { title: 'Bun', image: 'fixture-tall.jpg' }]} />

<HeldThing steps={[{ image: 'fixture-tall.jpg', title: 'First view', text: 'From here.' }, { image: 'fixture-wide.jpg', title: 'Second view' }]} />

<ClosingWindow title="Come and see" image="fixture-wide.jpg" caption="The shed" linkLabel="Visit" linkTo="/" />

<SlowStrip items={[{ image: 'fixture-wide.jpg' }, { image: 'fixture-tall.jpg' }, { image: 'fixture-wide.jpg' }]} />
`

const WORDS = `import { BigWords } from '../parts/scenes'

export function FixtureWords() {
  return <BigWords look="number" value="42" text="From a section of your own." sourceTo="/index-two" source="Our books." />
}
`

const COVER = `---
title: A cover
description: A page that opens with a poster and has bands.
---

<PosterCover look="behind" lines={['Buns at seven']} image="fixture-tall.jpg" imageAlt="A bun" ground="#C7321B" ink="#FBF3E4" stand={{ height: 60 }} />

Every morning we bake from seven, and on Sunday the doors stay closed while the ovens cool and the bakers sleep until noon. Come early on a Saturday, because the line is long and the buns are gone before the church bells ring.

<ColorBands bands={[{ mark: 'Weekdays', rows: [{ time: '07', title: 'Coffee' }] }, { mark: 'Sunday', second: 'Closed' }]} />
`

describe('the scene parts in a built site', () => {
  let copy: string
  let html: string
  beforeAll(async () => {
    copy = await fixtureSite('scenes')
    const front = readFileSync(join(copy, 'content/index.mdx'), 'utf8')
    writeFiles(copy, {
      'content/scenes.mdx': PAGE,
      'content/index-two.mdx': front.replace(/title: .*/, 'title: Second page').replace(/description: .*/, 'description: A second page to link to.'),
      'app/sections/fixture-words.tsx': WORDS,
      'content/cover.mdx': COVER,
      'app/sections/Footer.tsx': "export { NameEndingFooter as Footer } from '../parts/scenes'\n",
    })
    build(copy)
    html = readFileSync(join(copy, 'dist/scenes/index.html'), 'utf8')
  }, 180_000)
  afterAll(() => rmSync(copy, { recursive: true, force: true }))

  const body = () => parse(html).querySelector('main')!

  it('draws every picture from pictures/ in its sizes, with a size of its own, late unless needed first', () => {
    const images = body().querySelectorAll('img')
    expect(images.length).toBeGreaterThan(20)
    for (const img of images) {
      const picture = img.parentNode!
      expect(picture.tagName, img.toString()).toBe('PICTURE')
      for (const source of picture.querySelectorAll('source')) {
        expect(source.getAttribute('srcset')).toMatch(/ \d+w/)
        expect(source.getAttribute('sizes')).not.toBe('100vw')
      }
      expect(Number(img.getAttribute('width'))).toBeGreaterThan(0)
      expect(Number(img.getAttribute('height'))).toBeGreaterThan(0)
    }
    // The cover's land loads at once, the back layer first; everything further down waits.
    expect(images.slice(0, 2).map((i) => i.getAttribute('loading'))).toEqual(['eager', 'eager'])
    expect(images.slice(2).filter((i) => i.getAttribute('loading') !== 'lazy')).toEqual([])
    expect(images.filter((i) => i.getAttribute('fetchpriority') === 'high')).toEqual([images[0]])
  })
  it('has the script of each part that needs one, and no other', () => {
    const scripts = [...html.matchAll(/enhance-([a-z-]+?)-[\w-]{8}\.js/g)].map((m) => m[1]).sort()
    expect(scripts).toEqual([...SCRIPTED, 'section-menu'].sort())
    const other = readFileSync(join(copy, 'dist/index-two/index.html'), 'utf8')
    for (const name of SCRIPTED) expect(other).not.toContain(`enhance-${name}`)
    for (const name of names) expect(other, name).not.toContain('.gw-bento{')
  })
  it('opens a page with a cover under the header, its object shaped from the file', () => {
    const page = readFileSync(join(copy, 'dist/cover/index.html'), 'utf8')
    const main = parse(page).querySelector('main')!
    const img = main.querySelector('.gw-poster-object img')!
    const [width, height] = ['width', 'height'].map((a) => Number(img.getAttribute(a)))
    expect(img.getAttribute('fetchpriority')).toBe('high')
    expect(main.querySelector('.gw-poster')!.getAttribute('style')).toContain(`--gw-aspect:${Math.round((width! / height!) * 1000) / 1000}`)
    expect(main.querySelector('.gw-poster-object source')!.getAttribute('sizes')).toContain('calc(60vh * ')
    expect(main.querySelectorAll('h1')).toHaveLength(1)
    expect(page).toContain('--cover-ink: #FBF3E4')
    const css = [...page.matchAll(/<style>([\s\S]*?)<\/style>/g)].map((m) => m[1]).join('')
    const over = /:first-child[^{}]*\.site-header\{[^}]*position:absolute/
    expect(css).toMatch(over)
    for (const rule of ['.gw-bands', '--gw-bands-top:4.25rem', '--gw-bands-top:0px']) expect(css).toContain(rule)
    // Only where a cover is.
    expect(html).not.toMatch(over)
  })
  it('takes NameEndingFooter in place of the usual footer by one line in app/sections/', () => {
    expect(parse(html).querySelector('footer.gw-ending')).toBeTruthy()
    expect(html).not.toContain('class="gw-footer')
  })
  it('works from a section by import', () => {
    expect(html).toContain('From a section of your own.')
    expect(html).toContain('href="/index-two/"')
    expect(html).not.toContain('href="/index-two"')
  })
  it('give the header their edges and corner when one that is as wide as the screen opens the page', () => {
    const css = readFileSync(join(SITE, 'app/styles/blocks/scene-header.css'), 'utf8')
    const scenes = /:first-child:is\(([^)]*)\)\) \.site-header/.exec(css)![1]!.split(', ')
    // Bento panels, slides, the mosaic, labelled pictures and the sticky split have rules of their own.
    for (const full of ['poster', 'horizon', 'pairs', 'list', 'words', 'shelf', 'held', 'window', 'strip', 'bands', 'ending'])
      expect(scenes).toContain(`.gw-${full}`)
    expect(css).toContain('.site-header-row { max-width: none; padding-inline: var(--gw-edge, clamp(16px, 2.2vw, 40px)); }')
    expect(css).toContain(':is(.site-cta, .gw-menu-trigger) { border-radius: var(--gw-corner, 0); }')
    expect(css).toContain('.gw-menu-panel { left: var(--gw-edge, clamp(16px, 2.2vw, 40px)); right: var(--gw-edge, clamp(16px, 2.2vw, 40px)); }')
    expect(html).toContain('.site-header-row{')
  })
  it('keeps the scroll movement as the part wrote it: Chrome takes no timeline inside the animation shorthand', () => {
    const css = [...html.matchAll(/<style>([\s\S]*?)<\/style>/g)].map((m) => m[1]).join('')
    expect(css).toContain('animation-timeline:--gw-held')
    // A timeline's name standing bare in the shorthand (not a var() for a time).
    expect(css).not.toMatch(/animation:[^;}]* --gw-/)
  })
})
