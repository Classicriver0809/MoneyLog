import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { createContext, runInContext } from 'node:vm'
import { web } from './web.mjs'
import { art } from './icons.mjs'
import { expireExports, saveMobileCSV } from './share.mjs'

test.before(web)
test('packaged web client enables native mode and carries all required local assets', async () => {
  const client = await readFile('www/index.html', 'utf8')
  assert.match(client, /<html[^>]*data-mobile data-server>/)
  assert.match(client, /<head>/)
  assert.match(client, /href="mobile.css">\s*<\/head>/)
  assert.match(client, /src="share.js"><\/script>\s*<script src="src\//)
  assert.match(client, /src="src\/auth\.js"[\s\S]*src="src\/remote\.js"[\s\S]*src="src\/storage\.js"/)
  assert.match(await readFile('www/src/reports.js', 'utf8'), /saveMobileCSV\(/)
  assert.match(client, /connect-src 'self' https:;/)
  assert.match(client, /script-src 'self';/)
  for (const [, path] of client.matchAll(/(?:src|href)="([^"]+)"/g)) {
    assert.match(path, /^(?:src\/)?[a-zA-Z0-9_.-]+\.(css|js|svg)$/)
    assert.ok((await readFile('www/' + path)).length)
  }
  assert.match(await readFile('www/share.js', 'utf8'), /saveMobileCSV/)
  assert.match(await readFile('www/src/base.css', 'utf8'), /--safe-area-inset-top/)
})

test('packaged scripts start on the connection page and keep demo mode separate', async () => {
  const html = await readFile('www/index.html', 'utf8')
  for (const search of ['', '?demo=1']) {
    const elements = new Map()
    const document = {
      documentElement: { hasAttribute: (name) => html.includes(name) },
      getElementById(id) {
        if (!elements.has(id)) {
          elements.set(id, {
            id,
            style: {},
            value: '',
            innerHTML: '',
            elements: { namedItem: () => ({ value: '' }) },
            querySelectorAll: () => [],
            querySelector: () => null,
          })
        }
        return elements.get(id)
      },
      addEventListener() {},
      querySelectorAll: () => [],
    }
    const context = createContext({
      document,
      URL,
      URLSearchParams,
      location: { search, pathname: '/' },
      localStorage: { getItem: () => null },
      setInterval() {},
      setTimeout() {},
      clearTimeout() {},
      addEventListener() {},
    })
    context.window = context
    for (const [, src] of html.matchAll(/<script src="([^"]+)"/g)) {
      runInContext(await readFile('www/' + src, 'utf8'), context, { filename: src })
    }
    assert.equal(typeof context.saveMobileCSV, 'function')
    assert.equal(runInContext('onlineMode', context), !search)
    assert.equal(runInContext('isMobile', context), true)
    const main = document.getElementById('main').innerHTML
    if (search) assert.ok(runInContext('book.length', context) > 0)
    else assert.match(main, /连接你的服务器/)
  }
})

test('native configuration uses local web assets and HTTPS APIs, icons are valid PNG', async () => {
  const config = JSON.parse(await readFile('capacitor.config.json', 'utf8'))
  assert.equal(config.appId, 'dev.moneylog.app')
  assert.equal(config.server.url, undefined)
  assert.equal(config.server.cleartext, false)
  assert.equal(config.android.allowMixedContent, false)
  assert.equal(config.loggingBehavior, 'none')
  const png = art(192, 192)
  assert.equal(png.subarray(1, 4).toString(), 'PNG')
  assert.equal(png.readUInt32BE(16), 192)
})

test('CSV sharing preserves UTF-8 content and cleans up only old cached exports', async () => {
  const removed = []
  let exported, sent
  const storage = {
    readdir: async () => ({
      files: [
        { type: 'file', name: 'old.csv', mtime: 1 },
        { type: 'file', name: 'today.csv', mtime: Date.now() },
        { type: 'file', name: 'other.txt', mtime: 1 },
        { type: 'directory', name: 'folder.csv', mtime: 1 },
      ],
    }),
    deleteFile: async (options) => removed.push(options.path),
    writeFile: async (options) => {
      exported = options
      return { uri: 'file:///cache/' + options.path }
    },
  }
  const sharing = {
    share: async (options) => {
      sent = options
    },
  }
  const csv = '\ufeff收支,金额\r\n收入,3.25'
  await saveMobileCSV('本月/流水.csv', csv, storage, sharing)
  assert.equal(exported.data, csv)
  assert.equal(exported.directory, 'CACHE')
  assert.equal(exported.encoding, 'utf8')
  assert.match(exported.path, /^MoneyLogExports\/\d+-本月_流水\.csv$/)
  assert.deepEqual(sent.files, ['file:///cache/' + exported.path])
  await expireExports(storage)
  assert.deepEqual(removed, ['MoneyLogExports/old.csv'])
})
