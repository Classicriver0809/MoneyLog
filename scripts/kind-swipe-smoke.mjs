import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'

const browser = await chromium.launch({ channel: 'chrome', headless: true })
try {
  const page = await browser.newPage({
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
  })
  page.setDefaultTimeout(5000)
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  await page.goto(new URL('../index.html', import.meta.url).href)
  const tap = (cmd) => page.locator('[data-go="' + cmd + '"]').first().tap()
  const cdp = await page.context().newCDPSession(page)
  const touch = (type, x, y = 150) =>
    cdp.send('Input.dispatchTouchEvent', {
      type: 'touch' + type,
      touchPoints: x == null ? [] : [{ x, y }],
    })
  const drag = async (x, end, y = 150) => {
    await touch('Start', x, y)
    await touch('Move', end, y)
  }
  const check = async (t) => {
    await page.waitForFunction((t) => {
      const track = document.querySelector('.trtrack')
      const panel = track.children[t]
      return !panel.inert &&
        Math.abs(panel.getBoundingClientRect().left - track.parentElement.getBoundingClientRect().left) < 0.5
    }, t)
    assert.equal(await page.locator('.trtabs .on').getAttribute('data-go'), 'kind:' + t)
    assert.equal(await page.locator('.trmodes .on').getAttribute('data-go'), 'kind:' + t)
    assert.equal(await page.locator('.trbody:not([inert])').count(), 1)
    assert.equal(await page.locator('#amt').textContent(), '68')
    assert.equal(await page.getByLabel('备注').inputValue(), '测试')
    assert.equal(await page.locator('.trsubpanel').count(), 0)
  }
  await tap('new')
  await tap('trCats')
  await tap('cat:1')
  await page.getByLabel('备注').fill('测试')
  await tap('key:6')
  await tap('key:8')
  await check(0)
  const pad = await page.locator('#trpad').elementHandle()
  await drag(300, 145, 230)
  const mid = await page.locator('.trtrack').evaluate((el) => ({
    x: el.getBoundingClientRect().left,
    next: el.children[1].getBoundingClientRect().left,
    preview: el.children[1].innerText,
    marker: new DOMMatrix(getComputedStyle(document.querySelector('.trtabs'), ':after').transform).m41,
  }))
  assert.ok(Math.abs(mid.x + 155) < 1 && Math.abs(mid.next - 235) < 1)
  assert.match(mid.preview, /主营业务收入/)
  assert.ok(mid.marker > 20 && mid.marker < 24)
  await touch('End')
  await check(1)
  await drag(100, 120)
  await touch('End')
  await check(1)
  await drag(100, 275)
  await touch('Cancel')
  await check(1)
  await drag(100, 260)
  await touch('End')
  await check(0)
  assert.match(await page.locator('[data-go="trCats"]').innerText(), /运费/)
  await drag(100, 300)
  assert.ok((await page.locator('.trtrack').boundingBox()).x < 40)
  await touch('End')
  await check(0)
  await tap('kind:2')
  await check(2)
  assert.equal(await page.getByLabel('转入').count(), 1)
  await tap('kind:1')
  await page.locator('.trmodes [data-go="kind:0"]').tap()
  await check(0)
  assert.ok(await pad.evaluate((el) => el === document.querySelector('#trpad')))
  await touch('Start', 150, 250)
  await touch('Move', 170, 100)
  await touch('End')
  await check(0)
  await drag(5, 120)
  await touch('End')
  await page.locator('.trsection').waitFor({ state: 'detached' })
  // Start a fresh editor for the independent reduced-motion configuration.
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.reload()
  await page.evaluate(() => {
    simpleMode = true
    action('new')
  })
  assert.equal(await page.locator('.trtabs button').count(), 2)
  await page.locator('.trtabs [data-go="kind:1"]').click()
  assert.equal(await page.locator('.trtabs .on').innerText(), '收入')
  await drag(270, 70)
  await touch('End')
  assert.equal(await page.locator('.trtabs .on').innerText(), '收入')
  assert.equal(await page.locator('.trtrack').evaluate((el) => getComputedStyle(el).transitionDuration), '0s')
  assert.deepEqual(errors, [])
  console.log('记账类型切换通过跟手拖动、回弹、点选、取消、边缘返回、简单模式和减少动态效果测试。')
} finally {
  await browser.close()
}
