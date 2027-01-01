// Exercise the Android update UI without contacting a server or opening a real installer.
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { chromium } from 'playwright-core'

const { build } = createRequire(new URL('../mobile/package.json', import.meta.url))('esbuild')
const bundle = await build({
  entryPoints: ['mobile/scripts/updates.mjs'], bundle: true, write: false, globalName: 'updates',
})
const release = {
  versionCode: 100011, version: '0.3.0-build.11', size: 4194304, sha256: 'a'.repeat(64), notes: '测试更新',
}
const browser = await chromium.launch({ channel: 'chrome', headless: true })
try {
  const page = await browser.newPage({ viewport: { width: 360, height: 740 }, isMobile: true, hasTouch: true })
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  page.setDefaultTimeout(5000)
  await page.route('**/*', (route) => {
    const url = route.request().url()
    if (url === 'https://localhost/') return route.fulfill({
      contentType: 'text/html',
      body: '<!doctype html><html data-mobile><meta name="viewport" content="width=device-width"><body></body></html>',
    })
    if (url === 'https://home.example/updates/android')
      return route.fulfill({ json: release, headers: { 'Access-Control-Allow-Origin': 'https://localhost' } })
    return route.abort()
  })
  async function launch(build = 7) {
    await page.goto('https://localhost/')
    for (const css of ['src/base.css', 'src/pwa.css', 'mobile.css']) {
      await page.addStyleTag({ path: 'mobile/www/' + css })
    }
    await page.addScriptTag({ content: bundle.outputFiles[0].text })
    await page.evaluate((build) => {
      const state = window.mock = { downloads: 0, installs: 0, cancellations: 0 }
      const app = {
        getInfo: async () => ({ build: String(100000 + build), version: '0.3.0-build.' + build }),
      }
      const updater = {
        async installInfo() { return { upgraded: false } },
        async installInfo() { return { upgraded: false } },
        async addListener(event, handler) {
          if (event !== 'downloadProgress') throw Error(event)
          state.report = handler
          return { remove: async () => { delete state.report } }
        },
        async download(options) {
          state.options = options
          state.downloads++
          return new Promise((resolve, reject) => {
            state.complete = resolve
            state.fail = (code, message) => reject(Object.assign(Error(message), { code }))
          })
        },
        async cancelDownload({ versionCode }) {
          if (versionCode !== state.options.versionCode) throw Error('Wrong version')
          state.cancellations++
          state.fail('CANCELLED', '已取消下载。')
        },
        async install() { state.installs++ },
      }
      updates.enableUpdates({ app, updater })
    }, build)
  }

  const check = () => page.evaluate(() => window.moneylogCheckUpdates('https://home.example'))
  const button = (name) => page.getByRole('button', { name })
  const progress = page.locator('dialog[open] progress')
  async function start() {
    await launch()
    await check()
    await button('立即更新').click()
    await page.waitForFunction(() => mock.downloads === 1)
    assert.deepEqual(await page.evaluate(() => mock.options), {
      origin: 'https://home.example', versionCode: release.versionCode, size: release.size, sha256: release.sha256,
    })
  }
  async function report(part, phase = 'downloading') {
    await page.evaluate(({ part, phase }) => {
      const { versionCode, size } = mock.options
      mock.report({ versionCode, received: size * part, total: size, phase })
    }, { part, phase })
  }
  async function expectProgress(part) {
    await progress.waitFor()
    assert.equal(await progress.evaluate((bar) => bar.value / bar.max), part)
    assert.match(await page.locator('dialog[open]').innerText(), new RegExp(part * 100 + '%'))
  }

  await start()
  await report(0.25)
  await expectProgress(0.25)
  await button('收起').click()
  await progress.waitFor({ state: 'hidden' })
  await report(0.5)
  await check()
  await expectProgress(0.5)
  assert.match(await page.locator('dialog[open]').innerText(), /2\.00 \/ 4\.00 MB/)
  if (process.env.APK_PREVIEW) await page.screenshot({ path: process.env.APK_PREVIEW })
  assert.equal(await page.evaluate(() => mock.downloads), 1)
  await button('取消下载').click()
  await page.waitForFunction(() => mock.cancellations === 1)
  await progress.waitFor({ state: 'hidden' })
  assert.equal(await page.evaluate(() => mock.installs), 0)

  await start()
  await page.evaluate(() => mock.fail('TIMEOUT', '下载超时，请切换网络或稍后重试。'))
  await page.getByText(/下载超时/).first().waitFor()
  await button('重试').click()
  await page.waitForFunction(() => mock.downloads === 2)
  await report(1, 'verifying')
  await page.getByText(/校验/).first().waitFor()
  await page.evaluate(() => mock.fail('VERIFY_FAILED', '安装包校验未通过，请确认更新来源后重试。'))
  await page.getByText(/校验未通过/).first().waitFor()
  assert.equal(await page.evaluate(() => mock.installs), 0)

  await start()
  await button('收起').click()
  await report(1, 'verifying')
  await page.evaluate(() => mock.complete())
  await check()
  await button('继续安装').waitFor()
  assert.equal(await page.evaluate(() => mock.installs), 0)
  await button('继续安装').click()
  await page.waitForFunction(() => mock.installs === 1)
  await page.getByText(/已打开系统安装程序/).waitFor()
  const success = /更新成功|已更新至|已更新到|安装成功/
  assert.doesNotMatch(await page.locator('body').innerText(), success)
  await launch(11)
  await page.getByText(success).first().waitFor()
  assert.match(await page.locator('body').innerText(), /0\.3\.0-build\.11/)
  await launch(11)
  assert.doesNotMatch(await page.locator('body').innerText(), success)
  assert.deepEqual(errors, [])
  console.log('安卓更新进度、收起后恢复、取消、超时重试、校验失败及安装后版本确认通过。')
} finally {
  await browser.close()
}
