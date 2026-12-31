import test from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createHash } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import vm from 'node:vm'
import { service } from '../server/http.mjs'
import { publicFiles } from '../server/shell.mjs'

test('只有共享网页声明可安装应用，安装图片、服务脚本与 CSP 均完整', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'moneylog-pwa-'))
  const { server, store } = service({ dir, publicOrigin: '' })
  t.after(async () => {
    await new Promise((resolve) => server.close(resolve))
    store.close()
    await rm(dir, { recursive: true, force: true })
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const get = (path, options) => fetch('http://127.0.0.1:' + server.address().port + path, options)
  const html = await (await get('/')).text()
  assert.equal(await (await get('/index.html')).text(), html)
  assert.match(html, /data-server/)
  assert.match(html, /worker-src 'self'/)
  assert.match(html, /manifest-src 'self'/)
  assert.match(html, /rel="manifest" href="\/manifest.webmanifest"/)
  assert.match(html, /rel="apple-touch-icon" sizes="180x180" href="\/pwa\/icon-180.png"/)
  assert.doesNotMatch(await (await get('/demo')).text(), /data-server|webmanifest|worker-src/)
  const response = await get('/manifest.webmanifest')
  assert.match(response.headers.get('content-type'), /^application\/manifest\+json/)
  const manifest = await response.json()
  assert.equal(manifest.display, 'standalone')
  assert.equal(manifest.start_url, '/')
  assert.equal(manifest.scope, '/')
  assert.ok(manifest.icons.some((i) => i.purpose === 'maskable'))
  for (const size of ['192x192', '512x512'])
    assert.ok(manifest.icons.some((i) => i.sizes === size && !i.purpose))
  for (const { src, sizes } of [...manifest.icons, { src: '/pwa/icon-180.png', sizes: '180x180' }]) {
    const icon = await get(src)
    assert.equal(icon.headers.get('content-type'), 'image/png')
    const png = Buffer.from(await icon.arrayBuffer())
    assert.equal(png.toString('ascii', 1, 4), 'PNG')
    assert.equal(png.readUInt32BE(16) + 'x' + png.readUInt32BE(20), sizes)
  }
  const worker = await get('/sw.js', { method: 'HEAD' })
  assert.match(worker.headers.get('content-type'), /^text\/javascript/)
  assert.match(worker.headers.get('cache-control'), /no-store/)
  assert.match(worker.headers.get('cache-control'), /no-transform/)
  assert.equal((await get('/pwa/worker.js')).status, 404)
  assert.equal((await get('/sw.js', { method: 'POST' })).status, 404)
})

test('仅预缓存版本匹配的应用界面，保留其他缓存并跳过 API、参数、演示页和站外请求', async () => {
  const files = publicFiles()
  const origin = 'https://money.example.com'
  const events = {}
  let requests,
    name,
    claimed = false
  const removed = []
  vm.runInNewContext(files.get('/sw.js'), {
    URL,
    Request: class extends Request {
      constructor(path, options) {
        super(origin + path, options)
      }
    },
    self: {
      location: { origin },
      addEventListener(type, callback) {
        events[type] = callback
      },
      clients: {
        claim() {
          claimed = true
        },
      },
    },
    caches: {
      async open(key) {
        name = key
        return {
          addAll(list) {
            requests = list
          },
        }
      },
      async keys() {
        return [name, 'moneylog-shell-old', 'another-app']
      },
      async delete(key) {
        removed.push(key)
      },
      async match(path, options) {
        assert.equal(options.cacheName, name)
        return files.get(path)
      },
    },
  })
  async function run(type, request) {
    let response
    const capture = (promise) => {
      response = promise
    }
    events[type]({ request, waitUntil: capture, respondWith: capture })
    return response
  }
  await run('install')
  assert.match(name, /^moneylog-shell-[0-9a-f]{20}$/)
  assert.equal(claimed, false)
  assert.deepEqual(removed, [])
  const allowed = Array.from(requests, (request) => {
    const path = new URL(request.url).pathname
    assert.equal(request.redirect, 'error')
    assert.equal(request.integrity, 'sha256-' + createHash('sha256').update(files.get(path)).digest('base64'))
    return path
  })
  for (const [, src] of files.get('/').matchAll(/(?:src|href)="([^"]+)"/g))
    assert.ok(allowed.includes(new URL(src, origin).pathname), src)
  assert.ok(allowed.includes('/'))
  assert.ok(allowed.includes('/src/shop.svg'))
  await run('activate')
  assert.deepEqual(removed, ['moneylog-shell-old'])
  assert.ok(claimed)
  for (const path of ['/', '/index.html', '/src/shop.svg'])
    assert.equal(await run('fetch', new Request(origin + path)), files.get(path))
  for (const path of ['/api/state', '/api/change', '/demo', '/health', '/?id=1', '/sw.js']) {
    assert.equal(await run('fetch', new Request(origin + path)), undefined)
    assert.ok(!allowed.includes(path))
  }
  assert.equal(await run('fetch', new Request('https://other.example.com/')), undefined)
  assert.equal(await run('fetch', new Request(origin, { method: 'POST' })), undefined)
})
