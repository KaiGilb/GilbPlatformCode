// Loads a built page in a DOM, runs its module scripts, and reports what happens on clicks.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { JSDOM } from 'jsdom'

const [dist, page] = process.argv.slice(2)
const { window } = new JSDOM(readFileSync(join(dist, page), 'utf8'), { url: 'https://site.test/' })
const observers = []
window.IntersectionObserver = class {
  constructor(callback) {
    this.callback = callback
  }
  observe() {
    observers.push(this)
  }
  disconnect() {}
}
for (const key of ['window', 'document', 'navigator', 'IntersectionObserver', 'HTMLElement', 'Node']) {
  Object.defineProperty(globalThis, key, { value: key === 'window' ? window : window[key], configurable: true, writable: true })
}
const errors = []
console.error = (...args) => errors.push(args.join(' '))
globalThis.reportError = (error) => errors.push(String(error))

for (const script of window.document.querySelectorAll('script[type=module]')) {
  await import(pathToFileURL(join(dist, script.getAttribute('src'))).href)
}
const wait = () => new Promise((resolve) => setTimeout(resolve, 150))
const texts = () => [...window.document.querySelectorAll('main button')].map((b) => b.textContent)
const clickAll = async () => {
  for (const button of window.document.querySelectorAll('main button')) button.click()
  await wait()
}
await wait()
const before = texts()
await clickAll()
const afterFirstClick = texts()
for (const observer of observers) observer.callback([{ isIntersecting: true }])
await wait()
await clickAll()
process.stdout.write(JSON.stringify({ before, afterFirstClick, afterNear: texts(), errors }))
