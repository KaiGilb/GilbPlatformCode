// pictures/ -> public/_img/ (AVIF and WebP in several widths, one JPEG) and app/generated/pictures.json.
// File names carry a hash of the source, so an unchanged picture is not made again.
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join, parse } from 'node:path'
import { pathToFileURL } from 'node:url'
import sharp from 'sharp'

// 640 and 1024: the steps a phone picks, so it does not fetch far more than it shows.
export const WIDTHS = [480, 640, 800, 1024, 1200, 1600, 2000]
const FALLBACK_WIDTH = 1200
/** The full-screen viewer's own size, made when the source is larger than the largest page width. */
const FULL_WIDTH = 2880
// From 800 wide a phone shows a picture at two or more pixels to the point, where the lower quality is
// not seen and the file is a quarter smaller. Small files and the full-screen one keep the higher.
const SETTINGS = { avif: { quality: 50, effort: 4 }, avifLarge: { from: 800, quality: 42, effort: 4 }, webp: { quality: 76 }, jpg: { quality: 76, mozjpeg: true } }

/** The fixed widths the source can fill, plus its own width when it is below the largest. Never larger. */
export function widthsFor(sourceWidth) {
  const widths = WIDTHS.filter((w) => w <= sourceWidth)
  if (sourceWidth < WIDTHS.at(-1) && !widths.includes(sourceWidth)) widths.push(sourceWidth)
  return widths
}

const slug = (name) => name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'picture'

export async function buildPictures(root = process.cwd()) {
  const sourceDir = join(root, 'pictures')
  const outDir = join(root, 'public/_img')
  mkdirSync(outDir, { recursive: true })
  mkdirSync(join(root, 'app/generated'), { recursive: true })

  const names = existsSync(sourceDir)
    ? readdirSync(sourceDir, { recursive: true }).map(String).filter((f) => /\.(jpe?g|png|webp)$/i.test(f)).sort()
    : []
  const manifest = {}
  const wanted = new Set()
  let made = 0

  for (const file of names) {
    const name = file.replaceAll('\\', '/')
    const source = readFileSync(join(sourceDir, file))
    const hash = createHash('sha256').update(source).update(JSON.stringify(SETTINGS)).digest('hex').slice(0, 8)
    let meta, stats
    try {
      meta = await sharp(source).metadata()
      stats = await sharp(source).rotate().flatten({ background: '#ffffff' }).resize(1, 1, { fit: 'fill' }).raw().toBuffer()
    } catch (error) {
      throw new Error(`pictures/${name} cannot be read as a picture: ${error.message}`)
    }
    // Phone cameras store some pictures on their side.
    const turned = (meta.orientation ?? 1) >= 5
    const width = turned ? meta.height : meta.width
    const height = turned ? meta.width : meta.height
    const sized = (w) => ({ width: w, height: Math.round((height * w) / width) })

    const make = async (w, ext, suffix = '') => {
      const fileName = `${slug(parse(name).name)}-${w}-${hash}${suffix}.${ext}`
      wanted.add(fileName)
      const target = join(outDir, fileName)
      if (!existsSync(target)) {
        let image = sharp(source).rotate().resize({ width: w, withoutEnlargement: true })
        if (ext === 'jpg') image = image.flatten({ background: '#ffffff' }).jpeg(SETTINGS.jpg)
        else if (ext === 'webp') image = image.webp(SETTINGS.webp)
        else image = image.avif(w >= SETTINGS.avifLarge.from && !suffix ? { quality: SETTINGS.avifLarge.quality, effort: SETTINGS.avifLarge.effort } : SETTINGS.avif)
        await image.toFile(target)
        made++
      }
      return { url: `/_img/${fileName}`, ...sized(w) }
    }

    const widths = widthsFor(width)
    const full = width > WIDTHS.at(-1) ? Math.min(FULL_WIDTH, width) : 0
    manifest[name] = {
      full: full ? { avif: await make(full, 'avif', '-full'), webp: await make(full, 'webp', '-full') } : null,
      width,
      height,
      color: `#${[...stats.subarray(0, 3)].map((v) => v.toString(16).padStart(2, '0')).join('')}`,
      alpha: Boolean(meta.hasAlpha),
      avif: await Promise.all(widths.map((w) => make(w, 'avif'))),
      webp: await Promise.all(widths.map((w) => make(w, 'webp'))),
      fallback: await make(Math.min(FALLBACK_WIDTH, width), 'jpg'),
    }
  }

  for (const file of readdirSync(outDir)) if (!wanted.has(file)) rmSync(join(outDir, file))
  writeFileSync(join(root, 'app/generated/pictures.json'), `${JSON.stringify(manifest, null, 2)}\n`)
  return { pictures: names.length, made }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { pictures, made } = await buildPictures()
  console.log(`Pictures: ${pictures} source, ${made} files made.`)
}
