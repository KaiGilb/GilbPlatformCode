// Serves dist/ with compression, the way a static host does. Port 5195 (or PORT), else the next free one.
import { createReadStream, existsSync, statSync } from 'node:fs'
import { createServer } from 'node:http'
import { extname, join, normalize, sep } from 'node:path'
import { createGzip } from 'node:zlib'
import { freePort } from './lib/port.mjs'

const dist = join(process.cwd(), 'dist')
const first = Number(process.env.PORT || 5195)
const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.xml': 'application/xml', '.txt': 'text/plain; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.avif': 'image/avif', '.woff2': 'font/woff2' }
const isFile = (path) => existsSync(path) && statSync(path).isFile()

const server = createServer((request, response) => {
  let path
  try {
    path = normalize(decodeURIComponent(new URL(request.url, 'http://localhost').pathname))
  } catch {
    response.writeHead(400).end()
    return
  }
  const wanted = join(dist, path)
  if (!wanted.startsWith(dist + sep) && wanted !== dist) return void response.writeHead(403).end()
  let file = path.endsWith(sep) ? join(wanted, 'index.html') : wanted
  if (!isFile(file) && isFile(join(wanted, 'index.html'))) return void response.writeHead(308, { location: `${path}/` }).end()
  let status = 200
  if (!isFile(file)) {
    status = 404
    file = join(dist, '404.html')
    if (!isFile(file)) return void response.writeHead(404).end('Not found. Run npm run build first.')
  }
  const type = types[extname(file)] ?? 'application/octet-stream'
  const compress = /^(text|application\/(json|xml))|svg/.test(type) && /\bgzip\b/.test(request.headers['accept-encoding'] ?? '')
  response.writeHead(status, { 'content-type': type, ...(compress ? { 'content-encoding': 'gzip' } : {}) })
  const stream = createReadStream(file)
  if (compress) stream.pipe(createGzip()).pipe(response)
  else stream.pipe(response)
})

async function listen(from) {
  const port = await freePort(from)
  server.once('error', (error) => {
    if (error.code !== 'EADDRINUSE') throw error
    listen(port + 1)
  })
  server.listen(port, '127.0.0.1', () => {
    if (port !== first) console.error(`Port ${first} is taken.`)
    console.log(`http://localhost:${port}/`)
  })
}
await listen(first)
