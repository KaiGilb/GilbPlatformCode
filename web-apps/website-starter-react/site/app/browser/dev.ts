// Dev only: starts the parts found on the page, the same way the built scripts do.
import { hydrate } from './hydrate'
import { mount } from './mount'

const enhancers = import.meta.glob('../enhance/*.ts')
const islands = import.meta.glob('../islands/*.tsx')

export function start(): void {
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
