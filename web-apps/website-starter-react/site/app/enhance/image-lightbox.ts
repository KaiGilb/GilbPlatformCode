// Opens pictures full screen. The viewer itself is fetched only when a picture is first touched.
import { enhanceImageLightboxes } from '@kaigilb/gilbwebsitecode-react-image-lightbox/enhance'

// The viewer asks for the AVIF file. A browser that shows the pictures as WebP gets the WebP one.
if ([...document.querySelectorAll<HTMLImageElement>('picture img')].some((img) => img.currentSrc.endsWith('.webp'))) {
  for (const link of document.querySelectorAll<HTMLAnchorElement>('a[data-lightbox][data-full]')) link.dataset.full = link.href
}
enhanceImageLightboxes()
