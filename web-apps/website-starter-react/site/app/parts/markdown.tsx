// A picture written in Markdown: ![What it shows](boat.jpg#wide "The caption")
import type { ComponentProps } from 'react'
import { Picture } from './Picture'

const WORDS = ['wide', 'full', 'no-zoom', 'zoom']

export function readPictureAddress(address: string): { src: string; size?: 'wide' | 'full'; zoom?: boolean } {
  const [path = '', hash = ''] = address.split('#')
  const src = decodeURIComponent(path).replace(/^(\.{0,2}\/)*(pictures\/)?/, '')
  const words = hash.split(/[,&+ ]|%20/).filter(Boolean)
  const unknown = words.find((w) => !WORDS.includes(w))
  if (unknown) throw new Error(`The picture "${address}": "#${unknown}" is not one of ${WORDS.map((w) => `#${w}`).join(', ')}.`)
  return {
    src,
    size: words.includes('wide') ? 'wide' : words.includes('full') ? 'full' : undefined,
    zoom: words.includes('no-zoom') ? false : words.includes('zoom') ? true : undefined,
  }
}

const SIZES = { wide: '(min-width: 1100px) 64rem, 100vw', full: '100vw', column: '(min-width: 768px) 42rem, 100vw' }

export function MarkdownPicture({ src = '', alt = '', title, ...rest }: ComponentProps<'img'>) {
  const address = String(src)
  // A picture from another site stays as written.
  if (/^(https?:)?\/\//i.test(address)) return <img src={address} alt={alt} title={title} />
  const { src: name, size, zoom } = readPictureAddress(address)
  return <Picture {...rest} src={name} alt={alt} caption={'data-row' in rest || 'data-block' in rest ? title : undefined} size={size} zoom={zoom} sizes={SIZES[size ?? 'column']} />
}
