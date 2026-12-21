#!/usr/bin/env node
// AutoBlog CLI — single entry point.
// Pipeline: DialogueValidator → LLMTransform → QualityGate → MdWriter.
// All orchestration logic lives in lib/pipeline.ts so tests can import it
// without triggering process.exit.

import { runPipeline } from './lib/pipeline.ts'

runPipeline(process.argv.slice(2), {
  cwd: process.cwd(),
  env: process.env,
  stdout: process.stdout,
  stderr: process.stderr,
}).then(
  (code) => process.exit(code),
  (e: unknown) => {
    process.stderr.write(`[autoblog] FATAL: ${(e as Error).stack ?? String(e)}\n`)
    process.exit(1)
  },
)
