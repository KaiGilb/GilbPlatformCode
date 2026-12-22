// The build of the small scripts: one module per part in app/enhance/ and app/islands/.
// The finishing step (scripts/finish.mjs) adds a script only to a page that holds its part.
import { readdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { defineConfig, type Plugin } from 'vite'
import { scriptStylesPlugin } from './scripts/lib/part-styles.mjs'
import { buildValues } from './vite.shared.mjs'

const list = (dir: string, pattern: RegExp) =>
  readdirSync(resolve(dir), { withFileTypes: true })
    .filter((e) => e.isFile() && pattern.test(e.name))
    .map((e) => e.name.replace(pattern, ''))

const enhancers = list('app/enhance', /\.ts$/)
const islands = list('app/islands', /\.tsx$/)

const input: Record<string, string> = {}
for (const name of enhancers) input[`enhance-${name}`] = resolve('app/enhance', `${name}.ts`)
for (const name of islands) input[`island-${name}`] = `virtual:island/${name}`
if (Object.keys(input).length === 0) input.none = 'virtual:none'

// An island's entry is tiny. React and the component load when the element comes near the view.
const entries: Plugin = {
  name: 'part-entries',
  resolveId: (id) => (id.startsWith('virtual:') ? `\0${id}` : null),
  load(id) {
    if (id === '\0virtual:none') return ''
    if (!id.startsWith('\0virtual:island/')) return null
    const name = id.slice('\0virtual:island/'.length)
    const mount = JSON.stringify(resolve('app/browser/mount.ts'))
    const hydrate = JSON.stringify(resolve('app/browser/hydrate.ts'))
    const component = JSON.stringify(resolve('app/islands', `${name}.tsx`))
    return [
      `import { mount } from ${mount}`,
      `mount(${JSON.stringify(name)}, () => Promise.all([import(${hydrate}), import(${component})]))`,
    ].join('\n')
  },
}

// Vite wraps every import() in a helper that preloads the chunk's files. The parts have none to
// preload, and the helper is a third of the smallest script.
const noPreloadHelper: Plugin = {
  name: 'no-preload-helper',
  enforce: 'pre',
  load: (id) => (id === '\0vite/preload-helper.js' ? 'export const __vitePreload = (load) => load()' : null),
}

export default defineConfig({
  plugins: [noPreloadHelper, entries, scriptStylesPlugin()],
  define: buildValues(),
  publicDir: false,
  build: {
    outDir: 'build/browser',
    emptyOutDir: true,
    manifest: true,
    modulePreload: false,
    // The styles of the parts are already inside each page; this build's CSS is not used.
    cssCodeSplit: false,
    rolldownOptions: {
      input,
      preserveEntrySignatures: false,
      output: {
        entryFileNames: 'assets/parts/[name]-[hash].js',
        chunkFileNames: 'assets/parts/[name]-[hash].js',
        assetFileNames: 'assets/parts/[name]-[hash][extname]',
        codeSplitting: {
          groups: [{ name: 'react', test: /node_modules[\\/](react|react-dom|scheduler)[\\/]/ }],
        },
      },
    },
  },
})
