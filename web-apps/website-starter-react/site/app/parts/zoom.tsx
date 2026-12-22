// Full-screen pictures (the image-lightbox part): where a picture opens, and the link that opens it.
import { createContext, useContext, type ReactNode } from 'react'
import { lightbox } from '../../site.config'
import { useWords } from '../words'
import type { PictureEntry } from './pictures'

/** true in a post and in a gallery: every picture there opens. */
export const Opens = createContext(false)

/** Pictures that are part of a block of their own (a card, a band) do not open. */
export function NoZoom({ children }: { children: ReactNode }) {
  return <Opens value={false}>{children}</Opens>
}

export function useOpens(alt: string, zoom: boolean | 'off' | undefined): { opens: boolean; alone: boolean } {
  const inScope = useContext(Opens)
  const opens = lightbox && zoom !== false && zoom !== 'off' && alt.trim() !== '' && (inScope || zoom === true)
  return { opens, alone: opens && !inScope }
}

/** A link to the large file, so it works with scripts off. `alone`: a page that is not a post. */
export function ZoomLink({ entry, alt, alone, children }: { entry: PictureEntry; alt: string; alone: boolean; children: ReactNode }) {
  const { lightbox: words } = useWords()
  const last = <T,>(list: T[]) => list[list.length - 1]!
  const full = entry.full ?? { avif: last(entry.avif), webp: last(entry.webp) }
  return (
    <a
      className="gw-box-link zoom"
      href={full.webp.url}
      data-lightbox=""
      data-full={full.avif.url}
      aria-label={`${alt.trim()}, ${words.open}`}
      aria-haspopup="dialog"
      data-enhance={alone ? 'image-lightbox' : undefined}
      data-words={alone ? JSON.stringify(words) : undefined}
      data-lightbox-group={alone ? 'page' : undefined}
    >
      {children}
    </a>
  )
}
