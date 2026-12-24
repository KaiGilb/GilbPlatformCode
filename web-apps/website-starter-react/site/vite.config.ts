// The page build (and the dev server). The scripts a visitor may get are a separate build:
// vite.browser.config.ts.
import mdx from '@mdx-js/rollup'
import { reactRouter } from '@react-router/dev/vite'
import tailwindcss from '@tailwindcss/vite'
import remarkFrontmatter from 'remark-frontmatter'
import remarkGfm from 'remark-gfm'
import remarkMdxFrontmatter from 'remark-mdx-frontmatter'
import { defineConfig } from 'vite'
import { iconPlugin } from './scripts/lib/icon.mjs'
import { rehypeFirstGrid, rehypeNoLinkInLink, rehypePictures, remarkReadingTime } from './scripts/lib/markdown.mjs'
import { blockStylesPlugin } from './scripts/lib/part-styles.mjs'
import { buildValues } from './vite.shared.mjs'

export default defineConfig({
  plugins: [
    { enforce: 'pre', ...mdx({ remarkPlugins: [remarkFrontmatter, remarkMdxFrontmatter, remarkGfm, remarkReadingTime], rehypePlugins: [rehypeNoLinkInLink, rehypeFirstGrid, rehypePictures] }) },
    blockStylesPlugin(),
    iconPlugin(),
    tailwindcss(),
    reactRouter(),
  ],
  define: buildValues(),
  // The library's parts are shipped as TypeScript source, so the server build must compile them.
  ssr: { noExternal: [/^@kaigilb\//] },
})
