import { defineConfig } from 'vitest/config'
import { buildValues } from './vite.shared.mjs'

export default defineConfig({
  define: buildValues(),
  test: { include: ['test/**/*.test.{ts,tsx}'], exclude: ['test/.tmp/**', 'node_modules/**'], testTimeout: 30_000 },
})
