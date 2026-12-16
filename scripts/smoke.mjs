// End-to-end check with a fresh SQLite database and two isolated browser contexts.
import { chromium } from 'playwright-core'
import assert from 'node:assert/strict'
import { mkdtemp, rm, readFile } from 'node:fs/promises'
import { once } from 'node:events'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { service } from '../server/http.mjs'
const dir = await mkdtemp(join(tmpdir(), 'moneylog-ui-'))
const { store, server } = service({ dir, publicOrigin: '' })
let browser
const errors = []
try {
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const base = 'http://127.0.0.1:' + server.address().port
  browser = await chromium.launch({ channel: 'chrome', headless: true })
  async function phone() {
    const page = await browser.newPage({
      viewport: { width: 390, height: 844 },
      isMobile: true,
      hasTouch: true,
    })
    page.on('pageerror', (err) => {
      errors.push(err.message)
      console.error(err.message)
    })
    page.setDefaultTimeout(10000)
    await page.goto(base)
    return page
  }
  const button = (page, cmd) => page.locator('[data-go="' + cmd + '"]').first()
  const tap = async (page, cmd) => button(page, cmd).click()
  async function register(page, username, name) {
    const password = randomUUID()
    for (const [key, value] of Object.entries({ name, username, password, confirm: password }))
      await page.locator('#au-' + key).fill(value)
    await page.locator('.au-submit').click()
    await page.locator('.front').waitFor()
  }
  async function save(page, amount, note) {
    await tap(page, 'new')
    await page.getByLabel('备注').fill(note)
    for (const digit of amount) await tap(page, 'key:' + digit)
    await tap(page, 'save')
    await page.locator('.trsection').waitFor({ state: 'detached' })
  }
  const owner = await phone()
  await owner.locator('.au-setup').waitFor()
  await register(owner, 'store_owner', '店主')
  await save(owner, '18.5', '店主垫付')
  await tap(owner, 'tab:成员')
  await tap(owner, 'setInvite')
  await tap(owner, 'newInvite')
  const invitation = await owner.locator('#inviteCode').inputValue()
  await tap(owner, 'close')
  const staff = await phone()
  await staff.locator('[data-auth-mode=join]').click()
  await staff.locator('#au-code').fill(invitation)
  await register(staff, 'store_staff', '小林')
  await tap(staff, 'tab:流水')
  await tap(staff, 'detail:1')
  assert.match(await staff.locator('#layer').innerText(), /店主垫付/)
  assert.equal(await staff.locator('[data-go="edit:1"]').count(), 0)
  assert.equal(await staff.locator('.trsection').count(), 0)
  await tap(staff, 'close')
  await save(staff, '12', '成员采购')
  await tap(staff, 'detail:2')
  await staff.locator('#layer [data-go="edit:2"]').click()
  await staff.getByLabel('备注').fill('更新采购')
  await tap(staff, 'save')
  await staff.locator('#results').getByText('更新采购').waitFor()
  await button(owner, 'setPerson:1').waitFor()
  await tap(owner, 'back')
  await tap(owner, 'tab:流水')
  await owner.locator('#results').getByText('更新采购').waitFor()
  await tap(owner, 'back')
  await tap(owner, 'go:数据导出')
  const download = owner.waitForEvent('download')
  await tap(owner, 'rp-save')
  const csv = await readFile(await (await download).path(), 'utf8')
  assert.match(csv, /更新采购/)
  assert.match(csv, /店主垫付/)
  await tap(owner, 'back')
  await tap(owner, 'tab:成员')
  await tap(owner, 'setPerson:1')
  await tap(owner, 'setEdit:1')
  await owner.locator('#memberEnabled').selectOption('0')
  await tap(owner, 'updateMember:1')
  await staff.getByText(/当前没有可访问的账本/).waitFor()
  assert.doesNotMatch(await staff.locator('body').innerText(), /更新采购/)
  await tap(owner, 'back')
  await tap(owner, 'tab:设置')
  await tap(owner, 'logout')
  await tap(owner, 'logoutConfirm')
  await owner.locator('.au-login').waitFor()
  await owner.locator('a[href="/demo"]').click()
  await owner.locator('.front').waitFor()
  await owner.locator('.demo-return').click()
  await owner.locator('.au-login').waitFor()
  assert.deepEqual(errors, [])
  console.log(
    '通过两端浏览器检查，建账、邀请、权限、记账、更新、自动同步、导出、停用、退出和演示隔离均正常。',
  )
} finally {
  await browser?.close()
  await new Promise((resolve) => server.close(resolve))
  store.close()
  await rm(dir, { recursive: true, force: true })
}
