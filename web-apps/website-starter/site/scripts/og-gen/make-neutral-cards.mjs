// Writes the NEUTRAL default share cards (public/og-card.png, public/og-card-nb.png): 1200x630, 8-bit sRGB,
// no text, no name, so a site that has not made its own card never shows the starter's name. Uses sharp only
// (no ImageMagick). `npm run og:neutral-cards` rewrites them; `npm run og:default-cards` (needs ImageMagick)
// replaces them with on-brand text cards.
import sharp from 'sharp'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

const PUBLIC = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'public')
const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630"><rect width="1200" height="630" fill="#f3f4f6"/><rect width="16" height="630" fill="#9ca3af"/><rect x="80" y="300" width="220" height="6" fill="#9ca3af"/></svg>`
for (const f of ['og-card.png', 'og-card-nb.png']) {
  await sharp(Buffer.from(svg)).flatten({ background: '#f3f4f6' }).png({ compressionLevel: 9, palette: false }).removeAlpha().toFile(join(PUBLIC, f))
  console.log(`[og-neutral] wrote public/${f}`)
}
