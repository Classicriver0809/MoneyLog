// Simulate a failed script download with an otherwise healthy local service.
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import { service } from '../server/http.mjs'

const dir = await mkdtemp(join(tmpdir(), 'moneylog-startup-'))
const { store, server } = service({ dir, publicOrigin: '' })
let browser
try {
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const base = 'http://127.0.0.1:' + server.address().port + '/'
  browser = await chromium.launch({ channel: 'chrome', headless: true })
  const page = await browser.newPage({ serviceWorkers: 'block', viewport: { width: 375, height: 812 } })
  page.setDefaultTimeout(10000)
  const errors = []
  let reads = 0
  page.on('pageerror', (err) => errors.push(err.message))
  page.on('request', (req) => { if (req.url() === base + 'api/state') reads++ })

  // The native entry point and older HTML use individual scripts.
  const separate = (await readFile(new URL('../index.html', import.meta.url), 'utf8'))
    .replace('<html lang="zh-CN">', '<html lang="zh-CN" data-server>')
    .replace("connect-src 'none'", "connect-src 'self'")
  await page.route(base, (route) => route.fulfill({
    contentType: 'text/html; charset=utf-8', body: separate,
  }), { times: 1 })
  await page.route('**/src/state.js', (route) => route.abort(), { times: 1 })
  await page.goto(base)
  await page.locator('.au-startup button').waitFor()
  assert.match(await page.locator('main').innerText(), /界面加载失败/)
  assert.equal(reads, 0)
  await page.locator('.au-startup button').click()
  await page.locator('.au-setup').waitFor()
  assert.equal(reads, 1)

  // A broken bundle must fail the integrity check without leaving a blank page.
  await page.route('**/src/app-*.js', (route) => route.fulfill({
    contentType: 'text/javascript', body: 'throw Error("corrupt")',
  }), { times: 1 })
  await page.reload()
  await page.locator('.au-startup a').waitFor()
  assert.equal(reads, 1)
  await page.locator('.au-startup a').click()
  await page.locator('.au-setup').waitFor()
  assert.equal(reads, 2)

  await page.route('**/api/state', (route) => route.abort(), { times: 1 })
  await page.reload()
  await page.locator('.au-error').waitFor()
  assert.match(await page.locator('main').innerText(), /暂时无法连接/)
  await page.locator('.au-submit').click()
  await page.locator('.au-setup').waitFor()
  assert.equal(reads, 4)
  assert.deepEqual(errors, [])
  console.log('启动检查通过，缺失月份脚本、损坏应用文件和网络故障均可恢复。')
} finally {
  await browser?.close()
  await new Promise((resolve) => server.close(resolve))
  store.close()
  await rm(dir, { recursive: true, force: true })
}
