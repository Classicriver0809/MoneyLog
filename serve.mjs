import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
const host = '127.0.0.1'
const port = Number(process.env.PORT || 8190)
const mime = { html: 'text/html', js: 'text/javascript', css: 'text/css', svg: 'image/svg+xml' }
createServer(async (req, res) => {
  const path = req.url === '/' ? 'index.html' : req.url.slice(1)
  if (!['GET', 'HEAD'].includes(req.method) || !/^(?:index\.html|src\/[a-z]+\.(?:css|js|svg))$/.test(path)) {
    res.writeHead(404)
    res.end()
    return
  }
  try {
    const data = await readFile(new URL(path, import.meta.url))
    res.writeHead(200, {
      'Content-Type': mime[path.split('.').pop()] + '; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      'X-Frame-Options': 'DENY',
    })
    res.end(req.method === 'HEAD' ? undefined : data)
  } catch {
    res.writeHead(404)
    res.end()
  }
}).listen(port, host, () => console.log('MoneyLog http://' + host + ':' + port + '/'))
