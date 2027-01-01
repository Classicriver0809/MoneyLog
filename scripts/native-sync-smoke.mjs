// Exercise the packaged WebView client on its Android HTTPS origin.
// Routes model local assets and a tunnel. No external connections or real data.
import { chromium } from 'playwright-core'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { randomUUID } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { service } from '../server/http.mjs'

const dir = await mkdtemp(join(tmpdir(), 'moneylog-app-'))
const endpoint = 'https://home.example'
const origin = 'https://localhost'
const { store, server } = service({ dir, publicOrigin: endpoint })
const account = { username: 'demo', password: randomUUID(), name: '店主', bookName: '演示账本' }
let browser
try {
  const admin = store.session((await store.authenticate('setup', account)).key)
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
  context.setDefaultTimeout(15000)
  let offline = false,
    logins = 0
  await context.route('**/*', async (route) => {
    const request = route.request()
    const url = new URL(request.url())
    if (url.origin === origin) {
      const path = url.pathname === '/' ? 'index.html' : url.pathname.slice(1)
      if (!/^(src\/)?[a-zA-Z0-9_.-]+\.(js|html|css|svg)$/.test(path)) return route.abort()
      return route.fulfill({ path: join('mobile/www', path) })
    }
    if (offline || url.origin !== endpoint || !url.pathname.startsWith('/api/')) return route.abort()
    if (url.pathname === '/api/login') logins++
    const headers = { origin }
    for (const k of ['content-type', 'x-moneylog', 'authorization']) {
      if (request.headers()[k]) headers[k] = request.headers()[k]
    }
    const res = await fetch(base + url.pathname, {
      headers,
      method: request.method(),
      body: request.postData(),
    })
    return route.fulfill({
      status: res.status,
      headers: Object.fromEntries(res.headers),
      body: await res.text(),
    })
  })
  async function open() {
    const page = await context.newPage()
    await page.goto(origin)
    return page
  }
  async function authenticate(page, mode) {
    await page.locator('.au-' + mode).waitFor()
    await page.locator('#au-username').fill(account.username)
    await page.locator('#au-password').fill(account.password)
    await page.locator('.au-submit').click()
  }
  let page = await open()
  await page.locator('#au-server').fill(endpoint)
  await page.locator('.au-submit').click()
  await page.locator('[data-auth-mode=join]').click()
  await page.locator('[data-auth-mode=server]').click()
  const back = () => page.evaluate(() => window.moneylogBack())
  assert.equal(await back(), true)
  await page.locator('.au-join').waitFor()
  assert.equal(await back(), true)
  await authenticate(page, 'login')
  await page.locator('.front').waitFor()
  await page.locator('[data-go="tab:成员"]').click()
  await page.locator('#header [data-go="go:角色管理"]').click()
  assert.equal(await back(), true)
  await page.locator('#header [data-go="go:角色管理"]').waitFor()
  assert.equal(await back(), true)
  await page.locator('.front').waitFor()
  assert.equal(await back(), false)
  assert.equal(await page.locator('.pwa-install').count(), 0)
  const session = await page.evaluate(() => bearer)
  assert.equal(session.length, 43)
  const persisted = JSON.stringify(await context.storageState({ indexedDB: true }))
  assert.ok(!persisted.includes(session) && !persisted.includes(account.password))
  offline = true
  await page.close()
  page = await open()
  await authenticate(page, 'offline')
  await page.locator('.offline-view [data-go=new]').click()
  await page.getByLabel('备注').fill('安卓重开后补传')
  await page.locator('[data-go="key:6"]').click()
  await page.locator('[data-go=save]').first().click()
  await page.locator('.offline-pending').waitFor()
  await page.close()
  page = await open()
  await authenticate(page, 'offline')
  await page.locator('.offline-pending').waitFor()
  offline = false
  await page.evaluate(() => dispatchEvent(new Event('online')))
  await page.locator('.front').waitFor()
  assert.deepEqual(
    store.snapshot(admin).books[0].book.map((e) => e.note),
    ['安卓重开后补传'],
  )
  assert.equal(logins, 1)
  assert.deepEqual(errors, [])
  console.log('安卓打包资源在模拟 WebView 来源下通过断网重开、解锁、补传和登录隔离验证。')
} finally {
  await browser?.close()
  await new Promise((resolve) => server.close(resolve))
  store.close()
  await rm(dir, { recursive: true, force: true })
}
