import manifest from '../generated/pictures.json'

export interface PictureVariant {
  url: string
  width: number
  height: number
}

export interface PictureEntry {
  width: number
  height: number
  color: string
  alpha: boolean
  avif: PictureVariant[]
  webp: PictureVariant[]
  fallback: PictureVariant
}

export function findPicture(src: string): PictureEntry {
  const entry = (manifest as Record<string, PictureEntry>)[src]
  if (!entry) throw new Error(`There is no picture "${src}" in the folder pictures/.`)
  return entry
}
