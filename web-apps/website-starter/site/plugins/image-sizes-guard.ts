// @nuxt/image reads `sizes` as `breakpoint:size` pairs ("sm:100vw md:50vw"), not as the HTML
// attribute. A standard value such as "100vw" or "(max-width: 768px) 100vw, 50vw" is turned into
// a 1 px image (2 px at density 2). This guard drops such a value so the image falls back to
// its width/height (or the default breakpoints) and says so once. Cause and proof: AGENTS.md section 8.2.
import { isNuxtImageSizes } from '~/scripts/images/sizes.mjs'

export default defineNuxtPlugin({
  name: 'image-sizes-guard',
  setup() {
    // useImage() returns the one shared $img object whichever plugin runs first
    const img = useImage() as any
    const original = img?.getSizes
    if (typeof original !== 'function') return
    const warned = new Set<string>()
    img.getSizes = (input: string, options: any = {}) => {
      if (options.sizes !== undefined && !isNuxtImageSizes(options.sizes)) {
        const key = `${input} ${options.sizes}`
        if (!warned.has(key)) {
          warned.add(key)
          console.warn(`[image-sizes-guard] ${input}: sizes="${options.sizes}" is HTML syntax; @nuxt/image needs "sm:100vw md:50vw". Ignored.`)
        }
        options = { ...options, sizes: undefined }
      }
      return original(input, options)
    }
  },
})
