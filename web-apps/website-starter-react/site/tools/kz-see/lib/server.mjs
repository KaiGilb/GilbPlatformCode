import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'

const MIME = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.png': 'image/png', '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg', '.svg': 'image/svg+xml', '.webp': 'image/webp', '.avif': 'image/avif',
  '.ico': 'image/x-icon', '.woff': 'font/woff', '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8', '.xml': 'application/xml; charset=utf-8',
}

export function isInside(root, resolved) {
  return resolved === root || resolved.startsWith(root + path.sep)
}

function isFile(p) {
  try { return fs.statSync(p).isFile() } catch { return false }
}

/** Returns an absolute file path under root, or null. */
export function resolveRequest(root, urlPath) {
  let decoded
  try { decoded = decodeURIComponent(urlPath) } catch { return null }
  if (decoded.includes('\0')) return null
  const trailing = decoded.endsWith('/')
  const rel = decoded.replace(/^\/+/, '')
  const base = path.resolve(root, rel)
  if (!isInside(root, base)) return null
  const candidates = []
  if (rel === '' || trailing) candidates.push(path.join(base, 'index.html'))
  else candidates.push(base, base + '.html', path.join(base, 'index.html'))
  for (const c of candidates) {
    const r = path.resolve(c)
    if (!isInside(root, r)) continue
    if (isFile(r)) {
      // follow symlinks: the real path must stay inside the real root
      try { if (!isInside(fs.realpathSync(root), fs.realpathSync(r))) continue } catch { continue }
      return r
    }
  }
  return null
}

export async function startStaticServer(dir) {
  const root = fs.realpathSync(path.resolve(dir))
  const server = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://127.0.0.1')
    // reject raw traversal before URL normalisation matters
    const file = resolveRequest(root, u.pathname)
    if (!file) {
      res.writeHead(404, { 'content-type': 'text/plain' }); res.end('Not found'); return
    }
    res.writeHead(200, {
      'content-type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream',
      'cache-control': 'no-store',
    })
    fs.createReadStream(file).pipe(res)
  })
  await new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', resolve)
  })
  const port = server.address().port
  return {
    port, root, origin: `http://127.0.0.1:${port}`,
    close: () => new Promise((r) => { server.closeAllConnections?.(); server.close(() => r()) }),
  }
}
