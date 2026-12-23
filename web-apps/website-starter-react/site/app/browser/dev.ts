// Dev only: starts the parts found on the page, the same way the built scripts do.
import { hydrate } from './hydrate'
import { mount } from './mount'

const enhancers = import.meta.glob('../enhance/*.ts')
const islands = import.meta.glob('../islands/*.tsx')

/**
 * The parts' styles are added after the site's stylesheet, so in dev your own rules (site.css, from the
 * marker on) are copied to the very end, as the built pages have them.
 */
function siteStylesLast(): void {
  const own = [...document.querySelectorAll('style:not([data-site-css])')]
    .map((style) => style.textContent ?? '')
    .find((css) => css.includes('.site-css-starts'))
  if (own === undefined) return
  const last = document.querySelector('style[data-site-css]') ?? document.createElement('style')
  last.setAttribute('data-site-css', '')
  const css = own.slice(own.indexOf('.site-css-starts'))
  if (last.textContent !== css) last.textContent = css
  if (document.head.lastElementChild !== last) document.head.append(last)
}

export function start(): void {
  siteStylesLast()
  new MutationObserver(siteStylesLast).observe(document.head, { childList: true, subtree: true, characterData: true })
  for (const [path, load] of Object.entries(enhancers)) {
    const name = path.split('/').pop()!.replace(/\.ts$/, '')
    if (document.querySelector(`[data-enhance="${name}"]`)) void load()
  }
  for (const [path, load] of Object.entries(islands)) {
    const name = path.split('/').pop()!.replace(/\.tsx$/, '')
    mount(name, async () => [{ hydrate }, (await load()) as { default: never }])
  }
  if (document.querySelector('.cf-turnstile[data-sitekey]') && !document.querySelector('script[data-turnstile]')) {
    const script = document.createElement('script')
    script.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js'
    script.async = true
    script.dataset.turnstile = ''
    document.head.append(script)
  }
}
