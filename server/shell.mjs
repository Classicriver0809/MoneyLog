import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'

const read = (file) => readFileSync(new URL('..' + file, import.meta.url))
const head = `<link rel="manifest" href="/manifest.webmanifest">
<link rel="icon" type="image/png" sizes="192x192" href="/pwa/icon-192.png">
<link rel="apple-touch-icon" sizes="180x180" href="/pwa/icon-180.png">
<meta name="mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-title" content="MoneyLog">
<meta name="apple-mobile-web-app-status-bar-style" content="default">`

// Snapshot the public files together on startup. The demo and native bundles
// keep the original HTML and never register a service worker.
export function publicFiles() {
  const demo = read('/index.html').toString()
  // Load the browser client as one version. Losing one of the scripts used to
  // let the others start even when their shared state was never initialized.
  const parts = /<script src="(src\/[a-z-]+\.js)"><\/script>/g
  const source = [...demo.matchAll(parts)].map(([, path]) => read('/' + path)).join('\n;\n')
  const digest = createHash('sha256').update(source).digest()
  const bundle = '/src/app-' + digest.toString('hex').slice(0, 20) + '.js'
  const startup = '<section class="au-startup"><h1>正在载入 MoneyLog</h1><a href="/">重新加载</a></section>'
  const page = demo
    .replace('<html lang="zh-CN">', '<html lang="zh-CN" data-server>')
    .replace("connect-src 'none'", "connect-src 'self'; manifest-src 'self'; worker-src 'self'")
    .replace('<body>', head + '\n<body>')
    .replace('<main id="main"></main>', '<main id="main">' + startup + '</main>')
    .replace(parts, '')
    .replace('</body>', '<script src="' + bundle + '" integrity="sha256-' +
      digest.toString('base64') + '"></script>\n</body>')
  const manifest = read('/pwa/manifest.webmanifest')
  const files = new Map([
    ['/', page],
    [bundle, source],
    ['/manifest.webmanifest', manifest],
    ['/pwa/icon-180.png', read('/pwa/icon-180.png')],
    ['/src/shop.svg', read('/src/shop.svg')],
  ])
  for (const { src } of JSON.parse(manifest).icons) files.set(src, read(src))
  for (const [, path] of page.matchAll(/(?:href|src)="(src\/[a-z-]+\.(?:js|css))"/g))
    files.set('/' + path, read('/' + path))

  const hashes = {}
  for (const [path, content] of files)
    hashes[path] = 'sha256-' + createHash('sha256').update(content).digest('base64')
  const worker = 'const integrity = ' + JSON.stringify(hashes) + '\n' + read('/pwa/worker.js')
  const version = createHash('sha256').update(worker).digest('hex').slice(0, 20)
  files.set('/sw.js', 'const cacheName = "moneylog-shell-' + version + '"\n' + worker)
  for (const [, path] of demo.matchAll(parts)) files.set('/' + path, read('/' + path))
  files.set('/demo', demo)
  files.set('/index.html', page)
  return files
}
