import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import { service } from '../server/http.mjs'

const dir = await mkdtemp(join(tmpdir(), 'moneylog-share-'))
const { store, server } = service({ dir, publicOrigin: '' })
const admin = { username: 'test_profit_owner', password: randomUUID(), name: '店主', bookName: '店主私账' }
const staff = { username: 'test_profit_staff', password: randomUUID(), name: '小季' }
const shared = '合伙门店'
const errors = []
let browser
try {
  const login = async (mode, values) => store.session((await store.authenticate(mode, values)).key)
  const books = (user) => store.snapshot(user).books
  const shop = (user) => books(user).find((b) => b.bookName === shared)
  const change = (user, op) => {
    const b = shop(user)
    return store.change(user, { id: b?.id, version: b?.version, request: randomUUID(), op })
  }
  const owner = await login('setup', admin)
  change(owner, { type: 'create', name: shared })
  const { code } = change(owner, { type: 'invite', role: '成员' })
  const guest = await login('join', { ...staff, code })
  change(guest, { type: 'create', name: '成员私账' })
  const now = new Date()
  const d = now.getFullYear() + '-' + String(now.getMonth() + 1).padStart(2, '0') + '-01'
  change(owner, { type: 'save', entry: { p: 0, d, a: 0, c: '服务收入', t: 1, n: 12000 } })
  change(guest, { type: 'save', entry: { p: 1, d, a: 0, c: '运费', t: 0, n: 1800 } })
  const original = shop(owner).book
  const privateBooks = () => [owner, guest].map((user) => books(user).find((b) => b.bookName !== shared))
  const untouched = privateBooks()

  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  browser = await chromium.launch({ channel: 'chrome', headless: true })
  const button = (page, cmd) => page.locator('[data-go="' + cmd + '"]')
  const tap = (page, cmd) => button(page, cmd).click()
  const pick = (page, label) => page.locator('#ps-book').selectOption({ label })
  const sheet = (page) => page.locator('#layer .ps-shared')
  async function phone(account) {
    const page = await browser.newPage({ viewport: { width: 375, height: 812 }, hasTouch: true, isMobile: true })
    page.setDefaultTimeout(15000)
    page.on('pageerror', (err) => errors.push(err.message))
    await page.goto('http://127.0.0.1:' + server.address().port)
    await page.locator('#au-username').fill(account.username)
    await page.locator('#au-password').fill(account.password)
    await page.locator('.au-submit').click()
    await tap(page, 'tab:报表')
    await tap(page, 'go:利润分成')
    await pick(page, shared)
    return page
  }
  const writer = await phone(admin)
  const reader = await phone(staff)
  const published = (page) => button(page, 'ps-shared')
  const ratio = (page) => page.locator('.ps-partner [data-field="ratio"]').first()
  assert.equal(await published(reader).count(), 0)
  assert.equal(await button(reader, 'ps-share').count(), 0)
  await ratio(writer).fill('2')
  await tap(writer, 'ps-share')
  await published(reader).waitFor()
  assert.deepEqual(privateBooks(), untouched)
  assert.deepEqual(shop(owner).book, original)

  await pick(reader, '成员私账')
  assert.equal(await published(reader).count(), 0)
  await pick(reader, shared)
  await tap(reader, 'ps-step:-1')
  assert.equal(await published(reader).count(), 0)
  await tap(reader, 'ps-step:1')
  // A personal draft must not overwrite or change the published 2:1 split.
  await ratio(reader).fill('5')
  await tap(reader, 'ps-shared')
  const view = sheet(reader)
  await view.waitFor()
  assert.equal(await view.locator('input, select, textarea, [contenteditable=true]').count(), 0)
  assert.equal(await button(reader, 'ps-revoke').count(), 0)
  const rows = view.locator('.ps-result')
  assert.equal(await rows.count(), 2)
  assert.match(await rows.first().innerText(), /店主[\s\S]*应缴\D*52\.00[\s\S]*利润分成\D*68\.00/)
  assert.match(await rows.last().innerText(), /小季[\s\S]*应收\D*52\.00[\s\S]*利润分成\D*34\.00/)
  if (process.env.MONEYLOG_SHOTS)
    await reader.screenshot({ path: join(process.env.MONEYLOG_SHOTS, 'profit-shared-375.png') })
  await tap(reader, 'close')

  if (!(await sheet(writer).isVisible())) await tap(writer, 'ps-shared')
  await tap(writer, 'ps-revoke')
  await tap(writer, 'ps-unshare')
  await published(reader).waitFor({ state: 'detached' })
  assert.deepEqual(shop(owner).book, original)
  await tap(writer, 'ps-share')
  await tap(reader, 'ps-shared')
  await view.waitFor()
  change(owner, { type: 'member', index: 1, role: '成员', enabled: false })
  await view.waitFor({ state: 'detached' })
  assert.equal(shop(guest), undefined)
  assert.equal(await published(reader).count(), 0)
  assert.doesNotMatch(await reader.locator('#app').innerText(), /合伙门店|店主/)
  assert.deepEqual(shop(owner).book, original)
  assert.deepEqual(privateBooks(), untouched)
  assert.deepEqual(errors, [])
  console.log('分成一键分享、跨账本与月份隔离、成员只读、撤回、停用和流水不变检查通过。')
} finally {
  await browser?.close()
  await new Promise((resolve) => server.close(resolve))
  store.close()
  await rm(dir, { recursive: true, force: true })
}
