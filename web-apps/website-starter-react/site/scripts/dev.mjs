// The dev server on port 5195, or the next free one.
import { spawn } from 'node:child_process'
import { join } from 'node:path'
import { freePort } from './lib/port.mjs'

const first = Number(process.env.PORT || 5195)
const port = await freePort(first)
if (port !== first) console.log(`Port ${first} is taken.`)
const bin = join(process.cwd(), 'node_modules/@react-router/dev/bin.js')
const child = spawn(process.execPath, [bin, 'dev', '--port', String(port), '--strictPort'], { stdio: 'inherit' })
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => child.kill(signal))
child.on('exit', (code) => process.exit(code ?? 0))
