import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import { service } from '../server/http.mjs'

const dir = await mkdtemp(join(tmpdir(), 'moneylog-profit-'))
const { store, server } = service({ dir, publicOrigin: '' })
const admin = { username: 'test_shop', password: randomUUID(), name: '店主', bookName: '临时门店' }
const errors = []
let browser
try {
  const owner = store.session((await store.authenticate('setup', admin)).key)
  const books = () => store.snapshot(owner).books
  const change = (user, index, op) => {
    const { id, version } = books()[index]
    return store.change(user, { id, version, op, request: randomUUID() })
  }
  const { code } = change(owner, 0, { type: 'invite', role: '成员' })
  const staffPassword = randomUUID()
  const staff = store.session((await store.authenticate('join', {
    username: 'test_staff', password: staffPassword, name: '小季', code,
  })).key)
  change(owner, 0, { type: 'tag', kind: 'j', name: '柜台' })
  change(owner, 0, { type: 'create', name: '临时分店' })
  const now = new Date()
  const period = (offset) => {
    const d = new Date(now.getFullYear(), now.getMonth() + offset, 1)
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0')
  }
  const save = (user, index, t, n, extra = {}) => change(user, index, {
    type: 'save',
    entry: {
      p: user === owner ? 0 : 1, a: 0, d: period(0) + '-01', t, n,
      c: ['运费', '服务收入', '转账'][t], ...extra,
    },
  })
  save(owner, 0, 1, 12345, { j: 1 })
  save(owner, 0, 0, 1645)
  save(staff, 0, 1, 2830)
  save(staff, 0, 0, 1830)
  save(staff, 0, 0, -300, { refId: 4 })
  save(owner, 0, 2, 60000, { b: 1 })
  save(owner, 0, 1, 99000)
  change(owner, 0, { type: 'remove', id: 7 })
  save(staff, 0, 1, 7762, { d: period(-1) + '-01' })
  save(owner, 1, 0, 9972)
  const before = books()

  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  browser = await chromium.launch({ channel: 'chrome', headless: true })
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true })
  page.setDefaultTimeout(10000)
  page.on('pageerror', (err) => errors.push(err.message))
  page.on('request', (r) => {
    if (r.url().endsWith('/api/change')) errors.push('试算触发了写入请求')
  })
  const tap = (cmd) => page.locator('[data-go="' + cmd + '"]').first().click()
  const partners = page.locator('.ps-partner')
  const results = page.locator('.ps-result')
  const projects = page.locator('.ps-project')
  const field = (row, name) => row.locator('input[data-field="' + name + '"]')
  const periodInput = page.locator('#ps-month')
  const bookInput = page.locator('#ps-book')
  const checkLayout = async (mode) => {
    for (const width of [320, 1280, 390]) {
      await page.setViewportSize({ width, height: 844 })
      const overflow = await page.locator('#main, .ps, .ps-result, .ps-partner, .ps-project').evaluateAll(
        (nodes) => nodes.filter((n) => n.scrollWidth > n.clientWidth + 1).map((n) => n.className || n.id),
      )
      assert.deepEqual(overflow, [], mode + ' 在 ' + width + 'px 出现横向溢出')
      if (process.env.MONEYLOG_SHOTS) {
        await page.locator('#main').evaluate((el) => { el.scrollTop = 0 })
        await page.screenshot({ path: join(process.env.MONEYLOG_SHOTS, 'profit-' + mode + '-' + width + '.png') })
      }
    }
  }
  await page.goto('http://127.0.0.1:' + server.address().port)
  await page.locator('#au-username').fill(admin.username)
  await page.locator('#au-password').fill(admin.password)
  await page.locator('.au-submit').click()
  await tap('tab:报表')
  await tap('go:利润分成')
  assert.equal(await periodInput.inputValue(), period(0))
  assert.equal(await bookInput.locator('option:checked').innerText(), admin.bookName)
  assert.equal(await partners.count(), 2)
  assert.equal(await projects.count(), 0)
  const checkMonth = async () => {
    assert.match(await partners.nth(0).innerText(), /店主[\s\S]*123\.45[\s\S]*16\.45/)
    assert.match(await partners.nth(1).innerText(), /小季[\s\S]*28\.30[\s\S]*15\.30/)
  }
  await checkMonth()
  // The two members hold 107 and 13. The project tag must not count the same income twice.
  assert.equal(await results.count(), 2)
  assert.match(await results.nth(0).innerText(), /应缴\D*47\.00/)
  assert.match(await results.nth(1).innerText(), /应收\D*47\.00/)
  await field(partners.first(), 'ratio').fill('3')
  assert.match(await results.nth(0).innerText(), /应缴\D*17\.00/)
  assert.match(await results.nth(1).innerText(), /应收\D*17\.00/)
  await checkLayout('ledger')

  await periodInput.fill(period(-1))
  assert.equal(await field(partners.first(), 'ratio').inputValue(), '1')
  assert.match(await partners.nth(1).innerText(), /77\.62/)
  assert.doesNotMatch(await partners.first().innerText(), /123\.45/)
  await periodInput.fill(period(0))
  await checkMonth()
  assert.equal(await field(partners.first(), 'ratio').inputValue(), '3')
  await tap('ps-add:project')
  await field(projects.first(), 'income').fill('12')
  assert.match(await results.first().innerText(), /应缴\D*8\.00/)
  assert.match(await results.last().innerText(), /应收\D*20\.00/)
  await tap('ps-del:project-0')
  await field(partners.first(), 'ratio').fill('0')
  await field(partners.last(), 'ratio').fill('0')
  assert.equal(await results.count(), 0)
  assert.equal(await page.locator('[data-go="ps-export"]').count(), 0)
  await field(partners.last(), 'ratio').fill('1')
  await field(partners.first(), 'ratio').fill('3')
  const download = page.waitForEvent('download')
  await tap('ps-export')
  assert.match((await download).suggestedFilename(), /临时门店-利润分成-.+账本月度收支\.csv/)
  await page.emulateMedia({ media: 'print' })
  await page.evaluate(() => {
    window.print = () => {
      const sheet = document.getElementById('ps-print')
      if (!sheet.offsetWidth || !sheet.innerText.includes('小季') || !sheet.innerText.includes('-17.00'))
        throw Error('结算打印内容不完整')
      document.body.dataset.printed = '1'
    }
  })
  await tap('ps-print')
  assert.equal(await page.locator('body').getAttribute('data-printed'), '1')
  await page.emulateMedia({ media: 'screen' })
  await bookInput.selectOption({ label: '临时分店' })
  assert.equal(await partners.count(), 1)
  assert.match(await partners.first().innerText(), /99\.72/)
  assert.doesNotMatch(await page.locator('.ps').innerText(), /小季|123\.45/)

  await tap('ps-mode:manual')
  assert.equal(await partners.count(), 3)
  assert.equal(await projects.count(), 1)
  await field(projects.first(), 'income').fill('106')
  await field(projects.first(), 'expense').fill('6')
  await field(partners.first(), 'name').fill('小蓝')
  await field(partners.first(), 'expense').fill('10')
  assert.match(await results.first().innerText(), /小蓝/)
  assert.match(await results.first().innerText(), /应收\D*40\.00/)
  await tap('ps-add:project')
  await tap('ps-add:partner')
  assert.equal(await projects.count(), 2)
  assert.equal(await partners.count(), 4)
  await checkLayout('manual')
  await tap('ps-reset')
  await tap('ps-confirm')
  assert.equal(await field(projects.first(), 'income').inputValue(), '')
  assert.equal(await partners.count(), 3)
  await tap('ps-mode:ledger')
  await bookInput.selectOption({ label: admin.bookName })
  await checkMonth()
  assert.doesNotMatch(await page.locator('.ps').innerText(), /小蓝/)
  await page.goBack()
  await page.locator('.rp').waitFor()
  assert.equal(await page.locator('.ps').count(), 0)
  assert.deepEqual(books(), before, '试算不应修改任何账本或流水')
  // This guest owns a different ledger, but may only view the shared one.
  change(staff, 0, { type: 'create', name: '店员自用' })
  const guest = await browser.newPage()
  guest.setDefaultTimeout(10000)
  await guest.goto('http://127.0.0.1:' + server.address().port)
  await guest.locator('#au-username').fill('test_staff')
  await guest.locator('#au-password').fill(staffPassword)
  await guest.locator('.au-submit').click()
  await guest.locator('[data-go="tab:报表"]').click()
  await guest.locator('[data-go="go:利润分成"]').click()
  await guest.locator('#ps-book').selectOption({ label: '店员自用' })
  assert.equal(await guest.locator('[data-go="ps-export"]').count(), 1)
  await guest.locator('#ps-book').selectOption({ label: admin.bookName })
  assert.equal(await guest.locator('.ps-result').count(), 2)
  assert.equal(await guest.locator('[data-go="ps-export"],[data-go="ps-print"]').count(), 0)
  assert.deepEqual(errors, [])
  console.log('利润分成通过跨账本、换月、按人汇总、调整份额、手动录入、不同屏宽和返回检查。')
} finally {
  await browser?.close()
  await new Promise((resolve) => server.close(resolve))
  store.close()
  await rm(dir, { recursive: true, force: true })
}
