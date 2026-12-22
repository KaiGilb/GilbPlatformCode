import { findPicture, type PictureVariant } from './pictures'

export interface PictureProps {
  /** File name inside pictures/, such as "harbor.jpg". */
  src: string
  /** What the picture shows. Empty text ("") only for a picture that is decoration. */
  alt: string
  /** How wide it is shown, as in the HTML sizes attribute. */
  sizes?: string
  /** The one picture that is seen first on the page. */
  priority?: boolean
  className?: string
}

const srcSet = (variants: PictureVariant[]) => variants.map((v) => `${v.url} ${v.width}w`).join(', ')

export function Picture({ src, alt, sizes = '100vw', priority = false, className }: PictureProps) {
  if (typeof alt !== 'string') throw new Error(`The picture "${src}" has no alt text.`)
  const p = findPicture(src)
  return (
    <picture>
      <source type="image/avif" srcSet={srcSet(p.avif)} sizes={sizes} />
      <source type="image/webp" srcSet={srcSet(p.webp)} sizes={sizes} />
      <img
        src={p.fallback.url}
        width={p.width}
        height={p.height}
        alt={alt}
        className={className}
        style={p.alpha ? undefined : { backgroundColor: p.color }}
        loading={priority ? 'eager' : 'lazy'}
        decoding="async"
        fetchPriority={priority ? 'high' : undefined}
      />
    </picture>
  )
}
