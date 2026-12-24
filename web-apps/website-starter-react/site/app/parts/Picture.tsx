import type { CSSProperties } from 'react'
import tokens from '../../design-tokens.json'
import { findPicture, type PictureEntry, type PictureVariant } from './pictures'
import { useOpens, ZoomLink } from './zoom'
import '../styles/blocks/pictures.css'

export interface PictureProps {
  /** File name inside pictures/, such as "harbor.jpg". */
  src: string
  /** What the picture shows. Empty text ("") only for a picture that is decoration. */
  alt: string
  /** How wide it is shown, as in the HTML sizes attribute. */
  sizes?: string
  /** The one picture that is seen first on the page. */
  priority?: boolean
  /** Loads at once, without going first: for the others in the first row of a page. */
  eager?: boolean
  className?: string
  /** Shape it is cut to, width divided by height: 2.4 or "16/9". Empty: the picture's own. */
  ratio?: number | string
  /** The part that stays in view when it is cut: "50% 20%", "left top". */
  focus?: string
  /** Another picture or shape on narrow screens. */
  phone?: { src?: string; ratio?: number | string; focus?: string }
  /** No colour behind it while it loads: for a picture shown whole, not filling its box. */
  plain?: boolean
  /** Opens full screen. On by default in posts and galleries; `true` turns it on elsewhere, `false` off. */
  zoom?: boolean | 'off'
  /** The words under the picture. */
  caption?: string
  /** In a post: `wide` is wider than the text, `full` is the whole width. */
  size?: 'wide' | 'full'
}

/** Narrower than the md breakpoint: the same edge as Tailwind's max-md. */
export const PHONE_MEDIA = `(max-width: ${Number.parseFloat(tokens.brand.breakpoints.md) - 0.02}px)`

const srcSet = (variants: PictureVariant[]) => variants.map((v) => `${v.url} ${v.width}w`).join(', ')

export function ratioOf(value: number | string | undefined, src: string): number | undefined {
  if (value === undefined) return undefined
  const [w, h = '1'] = String(value).split(/[/:]/)
  const ratio = Number(w) / Number(h)
  if (!(ratio > 0)) throw new Error(`The picture "${src}" has a ratio "${value}" that is not a number like 2.4 or "16/9".`)
  return ratio
}

/**
 * A picture cut to a taller shape than its own is drawn larger than its box, so the browser must
 * pick a larger file: each length in sizes is multiplied by how much larger.
 */
export function scaleSizes(sizes: string, factor: number): string {
  if (factor <= 1.001) return sizes
  const entries: string[] = []
  let depth = 0
  let from = 0
  for (let i = 0; i <= sizes.length; i++) {
    if (sizes[i] === '(') depth++
    else if (sizes[i] === ')') depth--
    else if (i === sizes.length || (sizes[i] === ',' && depth === 0)) {
      entries.push(sizes.slice(from, i).trim())
      from = i + 1
    }
  }
  return entries
    .map((entry) => {
      let cut = -1
      let open = 0
      for (let i = 0; i < entry.length; i++) {
        if (entry[i] === '(') open++
        else if (entry[i] === ')') open--
        else if (entry[i] === ' ' && open === 0) cut = i
      }
      return `${entry.slice(0, cut + 1)}calc(${entry.slice(cut + 1)} * ${Number(factor.toFixed(3))})`
    })
    .join(', ')
}

const factorFor = (p: PictureEntry, ratio: number | undefined) => (ratio ? Math.max(1, p.width / p.height / ratio) : 1)

export function Picture({ src, alt, sizes: given, priority = false, eager = false, plain = false, className, ratio, focus, phone, zoom, caption, size, ...rest }: PictureProps) {
  const sizes = given ?? (size === 'wide' ? '(min-width: 1100px) 64rem, 100vw' : '100vw')
  if (typeof alt !== 'string') throw new Error(`The picture "${src}" has no alt text.`)
  const p = findPicture(src)
  const { opens, alone } = useOpens(alt, 'data-no-zoom' in rest ? false : zoom)
  const wide = ratioOf(ratio, src)
  const small = phone ? findPicture(phone.src ?? src) : undefined
  // On a phone: the phone shape, else the new picture's own shape, else the wide shape.
  const narrow = ratioOf(phone?.ratio, phone?.src ?? src) ?? (phone?.src ? undefined : wide)
  const crop = wide !== undefined || focus !== undefined || phone?.ratio !== undefined || phone?.focus !== undefined
  const style: CSSProperties & Record<string, string | number | undefined> = {
    // Read by starter.css, so that a rule of the site's own can change the background.
    '--picture-ground': p.alpha || plain ? undefined : p.color,
    '--pic-ratio': wide,
    '--pic-focus': focus,
    '--pic-ratio-phone': phone ? (narrow ?? 'auto') : undefined,
    '--pic-focus-phone': phone?.focus,
  }
  const names = [crop ? 'pic-crop' : '', crop && phone ? 'pic-crop-phone' : '', className ?? ''].filter(Boolean).join(' ')
  const phoneSizes = small ? scaleSizes(sizes, factorFor(small, narrow)) : sizes
  const wideSizes = scaleSizes(sizes, factorFor(p, wide))
  const picture = (
    <picture>
      {small ? (
        <>
          <source media={PHONE_MEDIA} type="image/avif" srcSet={srcSet(small.avif)} sizes={phoneSizes} width={small.width} height={small.height} />
          <source media={PHONE_MEDIA} type="image/webp" srcSet={srcSet(small.webp)} sizes={phoneSizes} width={small.width} height={small.height} />
        </>
      ) : null}
      <source type="image/avif" srcSet={srcSet(p.avif)} sizes={wideSizes} />
      <source type="image/webp" srcSet={srcSet(p.webp)} sizes={wideSizes} />
      <img
        src={p.fallback.url}
        width={p.width}
        height={p.height}
        alt={alt}
        className={names || undefined}
        style={style}
        loading={priority || eager ? 'eager' : 'lazy'}
        decoding="async"
        fetchPriority={priority ? 'high' : undefined}
        // A picture that is left out says so, or the viewer would take it anyway.
        data-lightbox={!opens && alt ? 'off' : undefined}
      />
    </picture>
  )
  const linked = opens ? <ZoomLink entry={p} alt={alt} alone={alone}>{picture}</ZoomLink> : picture
  // In a row beside others, each takes room by its shape, so all are as high.
  const inRow = 'data-row' in rest
  if (!caption && !size && !inRow && !('data-block' in rest)) return linked
  return (
    <figure className={size ? `fig fig-${size}` : 'fig'} style={inRow ? ({ '--fig-shape': Number(((wide ?? p.width / p.height)).toFixed(3)) } as CSSProperties) : undefined}>
      {linked}
      {caption ? <figcaption>{caption}</figcaption> : null}
    </figure>
  )
}
