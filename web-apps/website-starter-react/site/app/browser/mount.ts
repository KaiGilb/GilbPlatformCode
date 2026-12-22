// Starts the islands of one name: at once when marked eager, else when they come near the view.
import type { ComponentType } from 'react'

type Loaded = [{ hydrate: typeof import('./hydrate').hydrate }, { default: ComponentType<any> }]

export function mount(name: string, load: () => Promise<Loaded>, root: ParentNode = document): void {
  const start = async (element: HTMLElement) => {
    if (element.dataset.started) return
    element.dataset.started = 'true'
    const [{ hydrate }, { default: Component }] = await load()
    hydrate(element, Component)
  }
  for (const element of root.querySelectorAll<HTMLElement>(`[data-island="${name}"]`)) {
    if (element.dataset.eager !== undefined || !('IntersectionObserver' in window)) {
      void start(element)
      continue
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (!entries.some((e) => e.isIntersecting)) return
        observer.disconnect()
        void start(element)
      },
      { rootMargin: '200px' },
    )
    observer.observe(element)
  }
}
