import fs from 'node:fs'
import { createHash } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
const root = fileURLToPath(new URL('../', import.meta.url))
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8')
const output = process.argv[2] || path.resolve(root, 'dist/MoneyLog.html')
const hashes = []
const html = read('index.html')
  .replace(
    /<link rel="stylesheet" href="([^"]+)">/g,
    (_, file) =>
      '<style>' +
      read(file).replace(
        /url\(['"]?shop\.svg['"]?\)/g,
        "url('data:image/svg+xml;base64," + Buffer.from(read('src/shop.svg')).toString('base64') + "')",
      ) +
      '</style>',
  )
  .replace(/<script src="([^"]+)"><\/script>/g, (_, file) => {
    const source = read(file).replaceAll('\r\n', '\n')
    hashes.push("'sha256-" + createHash('sha256').update(source).digest('base64') + "'")
    return '<script>' + source + '</script>'
  })
  .replace("script-src 'self'", 'script-src ' + hashes.join(' '))
fs.mkdirSync(path.dirname(output), { recursive: true })
fs.writeFileSync(output, html)
console.log(output)
