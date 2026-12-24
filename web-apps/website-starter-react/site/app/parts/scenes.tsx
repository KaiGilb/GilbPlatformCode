// The large scene parts, each with the site's own pictures and links, in the language of the page.
// A content file uses them by name; a section imports them from here.
// A new one: its wrapper here, its line in `sceneComponents`, and app/enhance/<name>.ts if it has a script.
import { BentoPanels as Bento, type BentoPanelsProps } from '@kaigilb/gilbwebsitecode-react-bento-panels'
import { BigWords as Words, type BigWordsProps } from '@kaigilb/gilbwebsitecode-react-big-words'
import { ClosingWindow as Closing, type ClosingWindowProps } from '@kaigilb/gilbwebsitecode-react-closing-window'
import { ColorBands } from '@kaigilb/gilbwebsitecode-react-color-bands'
import { CutShelf as Shelf, type CutShelfProps } from '@kaigilb/gilbwebsitecode-react-cut-shelf'
import { HeldThing as Held, type HeldThingProps } from '@kaigilb/gilbwebsitecode-react-held-thing'
import { HorizonCover as Horizon, type HorizonCoverProps } from '@kaigilb/gilbwebsitecode-react-horizon-cover'
import { LabelledPicture as Labelled, type LabelledPictureProps } from '@kaigilb/gilbwebsitecode-react-labelled-picture'
import { NameEnding as Ending, type NameEndingProps } from '@kaigilb/gilbwebsitecode-react-name-ending'
import { PictureMosaic as Mosaic, type PictureMosaicProps } from '@kaigilb/gilbwebsitecode-react-picture-mosaic'
import { PicturePairs as Pairs, type PicturePairsProps } from '@kaigilb/gilbwebsitecode-react-picture-pairs'
import { PosterCover as Poster, type PosterCoverProps } from '@kaigilb/gilbwebsitecode-react-poster-cover'
import { SceneSlides as Slides, type SceneSlidesProps } from '@kaigilb/gilbwebsitecode-react-scene-slides'
import { ShowList as List, type ShowListProps } from '@kaigilb/gilbwebsitecode-react-show-list'
import { SlowStrip as Strip, type SlowStripProps } from '@kaigilb/gilbwebsitecode-react-slow-strip'
import { StickySplit as Split, type StickySplitProps } from '@kaigilb/gilbwebsitecode-react-sticky-split'
import type { SiteFooterProps } from '@kaigilb/gilbwebsitecode-react-site-footer'
import type { ComponentProps, ReactNode } from 'react'
import { inLanguage } from '../../scripts/lib/model.mjs'
import { mainLang, useLang, useWords } from '../words'
import { A } from './A'
import { Picture, type PictureProps } from './Picture'
import { findPicture } from './pictures'
import { NoZoom } from './zoom'
import '../styles/blocks/ending-footer.css'
import '../styles/blocks/over-header.css'
import '../styles/blocks/scene-header.css'

export { ColorBands }

/** The parts draw their links with this: the closing slash, and the language of the page. */
function LocalLink({ to, ...rest }: { to: string } & Omit<ComponentProps<'a'>, 'href'>) {
  const lang = useLang()
  return <A href={inLanguage(to, lang, mainLang)} {...rest} />
}

/** What a part takes for one picture. */
interface Slot {
  image?: string
  imageAlt?: string
  picture?: ReactNode
  focus?: string
}

/** How wide a picture is drawn that fills a box of this width and height, when it is `shape` times as wide as high. */
export const cover = (width: string, height: string, shape: number) => `max(${width}, calc(${height} * ${shape}))`

/** A file in pictures/ becomes the site's own picture; a file in public/ or elsewhere stays an address. */
function own<T extends Slot>(item: T, sizes: (shape: number) => string, load: Pick<PictureProps, 'priority' | 'eager' | 'plain'> = {}): T {
  const { image, picture, imageAlt, focus } = item
  if (picture || !image || /^(\/|https?:)/.test(image)) return item
  const file = findPicture(image)
  const shape = Number((file.width / file.height).toFixed(3))
  return { ...item, image: undefined, picture: <Picture src={image} alt={imageAlt ?? ''} focus={focus} sizes={sizes(shape)} {...load} /> }
}

/** The page's cover. With a cut-out object (`behind`) the part learns its shape from the file. */
export function PosterCover({ image, phoneImage, imageAlt, picture, focus, priority = true, ...props }: PosterCoverProps) {
  const local = image && !picture && !/^(\/|https?:)/.test(image) ? findPicture(image) : undefined
  const object = props.look === 'behind'
  const height = props.stand?.height ?? 56
  const shape = local ? Number((local.width / local.height).toFixed(3)) : 0
  const sizes = object
    ? `(min-width: 600px) min(92vw, calc(${height}vh * ${shape})), min(76vw, calc(${Math.round(height * 0.82)}vh * ${shape}))`
    : props.look === 'claim'
      ? `(min-width: 600px) ${cover('30vw', '74vh', shape)}, ${cover('78vw', '55vh', shape)}`
      : `(min-width: 600px) ${cover('100vw', '100vh', shape)}, ${cover('100vw', '100vh', shape)}`
  return (
    <NoZoom>
      <Poster
        linkComponent={LocalLink}
        {...props}
        focus={focus}
        priority={priority}
        {...(local
          ? {
              imageWidth: local.width,
              imageHeight: local.height,
              picture: <Picture src={image!} alt={imageAlt ?? ''} sizes={sizes} priority={priority} plain={object} phone={phoneImage ? { src: phoneImage } : undefined} />,
            }
          : { image, phoneImage, imageAlt, picture })}
      />
      {/* The header lies over a cover that opens the page, and takes its ink. */}
      {props.ink ? <style>{`body:has(.gw-poster:first-child) { --cover-ink: ${props.ink}; }`}</style> : null}
    </NoZoom>
  )
}

export function NameEnding(props: NameEndingProps) {
  return (
    <NoZoom>
      <Ending linkComponent={LocalLink} {...own(props, (r) => cover('100vw', '92vh', r))} />
    </NoZoom>
  )
}

/**
 * NameEnding as the site's footer, with the contact, menu and legal links of the usual one. In
 * app/sections/Footer.tsx: `export { NameEndingFooter as Footer } from '../parts/scenes'`, or a Footer
 * that draws <NameEndingFooter {...props} title="..." facts={[...]} />.
 */
export function NameEndingFooter({ brandName, tagline, links = [], navLabel, legal = [], legalLabel, contact, contactHeading, linkComponent, maxWidth: _, facts = [], ...props }: SiteFooterProps & Partial<NameEndingProps>) {
  const Link = (linkComponent ?? LocalLink) as (props: { to: string; children: ReactNode }) => ReactNode
  const list = (items: typeof links, label: string | undefined) =>
    items.length ? (
      <nav aria-label={label}>
        <ul>
          {items.map((item) => (
            <li key={item.href}>{item.external ? <a href={item.href}>{item.label}</a> : <Link to={item.href}>{item.label}</Link>}</li>
          ))}
        </ul>
      </nav>
    ) : null
  const reach = [
    ...(contact?.email ? [{ text: contact.email, href: `mailto:${contact.email}` }] : []),
    ...(contact?.phone ? [{ text: contact.phone, href: `tel:${contact.phone.replace(/[^+\d]/g, '')}` }] : []),
  ]
  return (
    <NameEnding
      as="footer"
      name={brandName}
      {...props}
      facts={[...facts, ...(reach.length ? [{ label: contactHeading ?? '', lines: reach }] : [])].slice(0, 3)}
      footer={
        <div className="ending-links">
          {tagline ? <p>{tagline}</p> : null}
          {list(links, navLabel)}
          {list(legal, legalLabel)}
        </div>
      }
    />
  )
}

export function SceneSlides({ scenes, priority, ...props }: SceneSlidesProps) {
  const { blocks } = useWords()
  return (
    <NoZoom>
      <Slides
        linkComponent={LocalLink}
        label={blocks.highlights}
        previousLabel={blocks.previous}
        nextLabel={blocks.next}
        {...props}
        priority={priority}
        scenes={scenes.map((scene, i) => {
          const whole = scene.fit === 'contain'
          const sizes = (r: number) =>
            whole ? '(min-width: 48rem) 60vw, 92vw' : `(min-width: 48rem) ${cover('60vw', '80vh', r)}, ${cover('92vw', '45vh', r)}`
          return own(scene, sizes, { priority: priority && i === 0, plain: whole })
        })}
      />
    </NoZoom>
  )
}

export function PictureMosaic({ tiles, priority, ...props }: PictureMosaicProps) {
  // The part draws the lead first: the tile marked `lead`, else the first.
  const lead = Math.max(0, tiles.findIndex((t) => t.lead))
  const wideLead = tiles.length === 3 || tiles.length === 6 ? 'min(66vw, 53rem)' : 'min(50vw, 40rem)'
  return (
    <NoZoom>
      <Mosaic
        linkComponent={LocalLink}
        {...props}
        priority={priority}
        tiles={tiles.map((tile, i) =>
          own(
            tile,
            (r) =>
              i === lead
                ? `(min-width: 48rem) ${cover(wideLead, 'min(46vw, 36rem)', r)}, ${cover('92vw', '115vw', r)}`
                : `(min-width: 48rem) ${cover('min(34vw, 27rem)', 'min(23vw, 18rem)', r)}, ${cover('46vw', '46vw', r)}`,
            { priority: priority && i === lead },
          ),
        )}
      />
    </NoZoom>
  )
}

export function LabelledPicture({ priority, ...props }: LabelledPictureProps) {
  const { blocks } = useWords()
  return (
    <NoZoom>
      <Labelled
        previousLabel={blocks.previousPoint}
        nextLabel={blocks.nextPoint}
        {...own(props, () => '(min-width: 62rem) min(52vw, 45rem), 92vw', { priority })}
        priority={priority}
      />
    </NoZoom>
  )
}

/** A cover opens a page, so its land loads at once unless `priority={false}`; a closing scene waits. */
export function HorizonCover({ layers, priority, ...props }: HorizonCoverProps & { priority?: boolean }) {
  const first = priority ?? props.variant !== 'closing'
  return (
    <NoZoom>
      <Horizon
        linkComponent={LocalLink}
        {...props}
        layers={layers?.map((layer, i) =>
          own(layer, (r) => `max(100vw, calc(${Math.round((layer.height ?? 0.46) * 100)}vh * ${r}))`, { priority: first && i === 0, eager: first }),
        )}
      />
    </NoZoom>
  )
}

export function StickySplit({ points, priority, ...props }: StickySplitProps) {
  return (
    <NoZoom>
      <Split
        {...props}
        priority={priority}
        points={points.map((point, i) => {
          const kind = point.frame ?? props.frame ?? 'screen'
          const sizes = (r: number) =>
            kind === 'phone'
              ? 'min(18rem, 70vw)'
              : kind === 'none'
                ? `(min-width: 64rem) ${cover('min(52vw, 42rem)', 'min(65vw, 53rem)', r)}, ${cover('92vw', '115vw', r)}`
                : '(min-width: 64rem) min(52vw, 42rem), 92vw'
          return own(point, sizes, { priority: priority && i === 0 })
        })}
      />
    </NoZoom>
  )
}

export function BentoPanels({ panels, priority, ...props }: BentoPanelsProps) {
  return (
    <NoZoom>
      <Bento
        linkComponent={LocalLink}
        {...props}
        priority={priority}
        panels={panels.map((panel, i) => {
          const width = i === 0 ? 'min(58vw, 44rem)' : 'min(42vw, 31rem)'
          const fill = panel.place === 'fill'
          const sizes = (r: number) =>
            fill
              ? `(min-width: 62rem) ${cover(width, i === 0 ? '33rem' : '18rem', r)}, ${cover('92vw', '24rem', r)}`
              : // An object at the foot is drawn exactly this wide: as high as its place allows, no wider than the panel.
                `(min-width: 62rem) min(${width}, calc(${i === 0 ? 24 : 15}rem * ${r})), min(80vw, calc(${i === 0 ? 24 : 15}rem * ${r}))`
          return own(panel, sizes, { priority: priority && i === 0, plain: !fill })
        })}
      />
    </NoZoom>
  )
}

/** The heights of `rooms`, in svh, as the part's own plan has them. */
const ROOMS: Record<number, number[]> = { 2: [86, 86], 3: [57, 64, 128], 4: [86, 57, 57, 86], 5: [57, 72, 57, 100, 86], 6: [86, 64, 57, 57, 86, 64] }

export function PicturePairs({ pictures, priority, ...props }: PicturePairsProps) {
  const look = props.look ?? 'pair'
  const n = pictures.length
  const sizes = (i: number) => (r: number) => {
    const at = (wide: [string, string], narrow: [string, string]) => `(min-width: 40rem) ${cover(...wide, r)}, ${cover(...narrow, r)}`
    if (look === 'rooms') {
      const h = ROOMS[Math.min(n, 6)]?.[i] ?? 96
      return at(['48vw', `min(${h}vh, ${Math.round(h * 1.05)}vw)`], ['94vw', '50vh'])
    }
    // Plates that do not fill a row of three stand first, each alone and large.
    if (look === 'plate') return i < n % 3 ? at(['86vw', 'min(82vh, 74vw)'], ['92vw', '115vw']) : at(['27vw', '34vw'], ['92vw', '115vw'])
    if (i % 2 === 0 && i === n - 1) return at(['100vw', 'min(92vh, 96vw)'], ['100vw', '78vh'])
    return i % 2 === 0 ? at(['57vw', 'max(min(108vh, 96vw), 480px)'], ['90vw', '68vh']) : at(['23vw', 'max(min(31vh, 26vw), 180px)'], ['58vw', '32vh'])
  }
  return (
    <NoZoom>
      <Pairs linkComponent={LocalLink} {...props} priority={priority} pictures={pictures.map((picture, i) => own(picture, sizes(i), { priority: priority && i === 0 }))} />
    </NoZoom>
  )
}

export function ShowList({ items, priority, ...props }: ShowListProps) {
  return (
    <NoZoom>
      <List
        linkComponent={LocalLink}
        {...props}
        priority={priority}
        items={items.map((item, i) =>
          own(item, (r) => `(min-width: 48rem) ${cover('40vw', 'min(72vh, 56vw)', r)}, ${cover('92vw', '34vh', r)}`, { priority: priority && i === 0 }),
        )}
      />
    </NoZoom>
  )
}

export function BigWords(props: BigWordsProps) {
  return (
    <NoZoom>
      <Words linkComponent={LocalLink} {...own(props, () => '(min-width: 40rem) 12vw, 24vw', { priority: props.priority })} />
    </NoZoom>
  )
}

export function CutShelf({ items, priority, ...props }: CutShelfProps) {
  const { blocks } = useWords()
  return (
    <NoZoom>
      <Shelf
        linkComponent={LocalLink}
        previousLabel={blocks.previous}
        nextLabel={blocks.next}
        {...props}
        priority={priority}
        items={items.map((item, i) =>
          own(
            item,
            (r) => `(min-width: 1024px) ${cover('27vw', '48vh', r)}, (min-width: 600px) ${cover('38vw', '48vh', r)}, ${cover('79vw', '48vh', r)}`,
            // The first four stand in the first screen.
            { priority: priority && i === 0, eager: priority && i < 4 },
          ),
        )}
      />
    </NoZoom>
  )
}

export function HeldThing({ steps, priority, ...props }: HeldThingProps) {
  const { blocks } = useWords()
  const whole = (props.fit ?? 'contain') === 'contain'
  const sizes = (r: number) =>
    whole
      ? `(min-width: 900px) min(52vw, calc(88vh * ${r})), min(100vw, calc(60vh * ${r}))`
      : `(min-width: 900px) ${cover('54vw', '100vh', r)}, ${cover('100vw', '62vh', r)}`
  return (
    <NoZoom>
      {/* With `priority` every view loads at once: the held screen needs them all. */}
      <Held label={blocks.inSteps} {...props} priority={priority} steps={steps.map((step, i) => own(step, sizes, { priority: priority && i === 0, eager: priority, plain: whole }))} />
    </NoZoom>
  )
}

export function ClosingWindow({ priority, ...props }: ClosingWindowProps) {
  return (
    <NoZoom>
      <Closing linkComponent={LocalLink} {...own(props, (r) => cover('100vw', '100vh', r), { priority })} priority={priority} />
    </NoZoom>
  )
}

/** The strip's four widths in turn, and its two on a phone. */
const SHOTS = [['max(27vw, 41vh)', '55vw'], ['max(19vw, 29vh)', '44vw'], ['max(35vw, 52vh)', '55vw'], ['max(23vw, 34vh)', '44vw']] as const

export function SlowStrip({ items, priority, ...props }: SlowStripProps) {
  const { blocks } = useWords()
  return (
    <NoZoom>
      <Strip
        label={blocks.details}
        pauseLabel={blocks.pauseStrip}
        playLabel={blocks.moveStrip}
        {...props}
        priority={priority}
        items={items.map((item, i) => {
          const [wide, narrow] = SHOTS[i % 4]!
          // Each picture is in the page twice (the strip goes round), so none is marked as the one seen first.
          return own(item, (r) => `(min-width: 600px) ${cover(wide, '36vh', r)}, ${cover(narrow, '28vh', r)}`, { eager: priority && i < 4 })
        })}
      />
    </NoZoom>
  )
}

export const sceneComponents = {
  BentoPanels,
  BigWords,
  ClosingWindow,
  ColorBands,
  CutShelf,
  HeldThing,
  HorizonCover,
  LabelledPicture,
  NameEnding,
  PictureMosaic,
  PicturePairs,
  PosterCover,
  SceneSlides,
  ShowList,
  SlowStrip,
  StickySplit,
}
