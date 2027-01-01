// Real browser smoke test for the install flow, offline shell, and failed updates.
// Serve static assets with a signed-out state only, with no database required.
import { chromium } from 'playwright-core'
import { createServer } from 'node:http'
import { once } from 'node:events'
import assert from 'node:assert/strict'
import { publicFiles } from '../server/shell.mjs'

const files = publicFiles()
const bundle = files.get('/').match(/<script src="(\/src\/app-[a-f0-9]+\.js)"/)[1]
const types = {
  js: 'text/javascript',
  css: 'text/css',
  png: 'image/png',
  svg: 'image/svg+xml',
  webmanifest: 'application/manifest+json',
}
let brokenRelease = false
const server = createServer((req, res) => {
  const path = req.url
  if (path === '/api/state') {
    res.writeHead(200, { 'Content-Type': 'application/json' })
    return res.end(JSON.stringify({ user: null, setup: false, stamp: '' }))
  }
  if (!files.has(path)) return res.writeHead(404).end()
  res.writeHead(200, {
    'Content-Type': types[path.split('.').pop()] || 'text/html; charset=utf-8',
    'Cache-Control': 'no-store',
  })
  let content = files.get(path)
  if (brokenRelease && path === '/sw.js') content = content.replace('moneylog-shell-', 'moneylog-shell-bad-')
  if (brokenRelease && path === bundle) content = '<html>proxy error</html>'
  res.end(content)
})
let browser
try {
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const base = 'http://127.0.0.1:' + server.address().port
  browser = await chromium.launch({ channel: 'chrome', headless: true })
  const context = await browser.newContext({
    viewport: { width: 375, height: 812 },
    isMobile: true,
    hasTouch: true,
  })
  const errors = []
  context.on('weberror', (e) => errors.push(e.error().message))
  context.setDefaultTimeout(12000)
  const page = await context.newPage()
  await page.goto(base + '/demo')
  await page.locator('.front').waitFor()
  assert.equal(await page.locator('.pwa-install').count(), 0)
  assert.equal(await page.evaluate(async () => (await navigator.serviceWorker.getRegistrations()).length), 0)

  await page.goto(base)
  await page.locator('.au-login').waitFor()
  await page.waitForFunction(() => !!navigator.serviceWorker.controller)
  // Exercise both installation paths regardless of the host browser's support.
  await page.evaluate(() => {
    pwaPrompt = null
  })
  await page.locator('.pwa-install').click()
  const dialog = page.getByRole('dialog')
  assert.match(await dialog.innerText(), /Safari/)
  assert.match(await dialog.innerText(), /Chrome/)
  await dialog.getByRole('button').click()
  await page.evaluate(() => {
    const event = new Event('beforeinstallprompt', { cancelable: true })
    event.prompt = () => window.dispatchEvent(new Event('appinstalled'))
    window.dispatchEvent(event)
  })
  await page.locator('.pwa-install').click()
  assert.equal(await page.locator('.pwa-install').count(), 0)

  const shell = await page.evaluate(async () => {
    const [name] = await caches.keys()
    const cache = await caches.open(name)
    return (await cache.keys()).map((req) => new URL(req.url).pathname)
  })
  assert.ok(shell.includes('/') && shell.includes(bundle))
  assert.ok(!shell.includes('/src/state.js'))
  assert.ok(!shell.some((path) => path.startsWith('/api/') || path === '/demo'))
  brokenRelease = true
  await page.evaluate(async () => {
    const reg = await navigator.serviceWorker.ready
    reg.addEventListener(
      'updatefound',
      () => {
        const worker = reg.installing
        worker.addEventListener('statechange', () => {
          window.testUpdate = worker.state
        })
      },
      { once: true },
    )
    await reg.update()
  })
  await page.waitForFunction(() => window.testUpdate === 'redundant')
  await context.setOffline(true)
  // Closing and reopening proves the previous release can still boot.
  await page.close()
  const reopened = await context.newPage()
  await reopened.addInitScript(() => Object.defineProperty(navigator, 'standalone', { value: true }))
  const response = await reopened.goto(base)
  assert.ok(response.fromServiceWorker())
  await reopened.locator('.au-error').waitFor()
  assert.equal(await reopened.locator('.pwa-install').count(), 0)
  assert.deepEqual(errors, [])
  console.log('PWA 安装引导、演示隔离、缓存范围、失败更新回退、离线冷启动均通过。')
} finally {
  await browser?.close()
  await new Promise((resolve) => server.close(resolve))
}
