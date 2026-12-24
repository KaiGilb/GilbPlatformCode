// Holds the points of a StickySplit still and lights the one in view.
import { enhanceStickySplit } from '@kaigilb/gilbwebsitecode-react-sticky-split/enhance'

document.querySelectorAll<HTMLElement>('[data-enhance="sticky-split"]').forEach((el) => enhanceStickySplit(el))
