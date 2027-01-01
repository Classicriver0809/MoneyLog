// Hold requests at the browser boundary so that a fast host cannot hide blocking UI.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import { service } from '../server/http.mjs'

const dir = await mkdtemp(join(tmpdir(), 'moneylog-write-queue-'))
const { store, server } = service({ dir, publicOrigin: '' })
const admin = { username: 'queue_owner', password: randomUUID(), name: '小林', bookName: '原账本' }
let browser, gate
try {
  const owner = store.session((await store.authenticate('setup', admin)).key)
  const books = () => store.snapshot(owner).books
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const base = 'http://127.0.0.1:' + server.address().port
  browser = await chromium.launch({ channel: 'chrome', headless: true })
  const page = await browser.newPage({
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
    serviceWorkers: 'block',
  })
  page.setDefaultTimeout(10000)
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  const tap = (cmd) => page.locator('[data-go="' + cmd + '"]').first().click()
  const notes = page.getByLabel('备注', { exact: true })
  const confirm = () => page.locator('.trmath [data-go=save]').click()
  const rows = page.locator('#results .trpart')
  const dialog = page.locator('dialog.ml-failure[open]')
  const appear = (locator) => locator.waitFor({ state: 'visible', timeout: 1200 })
  const closed = () => page.locator('#layer > *').first().waitFor({ state: 'detached', timeout: 1200 })
  async function settled() {
    await page.waitForFunction(() => !writing && !publishing && !outbox.some((item) => !item.error))
    assert.equal(await dialog.count(), 0)
  }
  async function create(kind, name) {
    await tap('create:' + kind)
    await page.locator('#newName').fill(name)
    await tap('make:' + kind)
    await closed()
    await appear(page.getByText(name, { exact: true }).first())
  }
  const balance = page.locator('.rp-budget .rp-number')
  async function setBudget(amount, left) {
    await tap('rp-edit')
    await page.locator('#rp-n').fill(String(amount))
    await tap('rp-set')
    await closed()
    assert.equal(await balance.innerText(), left.toFixed(2))
  }
  function hold(reject = false) {
    gate = { ...Promise.withResolvers(), rejectWrite: reject, attempts: [] }
    return gate
  }
  await page.route('**/api/change', async (route) => {
    const current = gate
    if (!current) return route.continue()
    current.attempts.push(route.request().postDataJSON())
    await current.promise
    if (current.rejectWrite) return route.fulfill({ status: 503, json: { error: '暂时不可用' } })
    return route.continue()
  })
  await page.goto(base)
  await page.locator('#au-username').fill(admin.username)
  await page.locator('#au-password').fill(admin.password)
  await page.locator('.au-submit').click()
  const [original] = books()
  await tap('go:账本列表')

  // The server does not know this ledger or either tag until we unblock the first request.
  const pending = hold()
  await create('账本', '新分店')
  await tap('tab:设置')
  await tap('go:商家')
  await create('商家', '本地仓库')
  await tap('back')
  await tap('go:项目')
  await create('项目', '试营业')
  await tap('back')
  await tap('go:预算')
  await setBudget(600, 600)
  await tap('back')
  await tap('go:记账设置')
  await tap('rename')
  await page.locator('#ledgerName').fill('二分店')
  await tap('renameSave')
  await closed()
  await appear(page.locator('[data-go="rename"]').filter({ hasText: '二分店' }))
  await tap('home')
  await tap('tab:流水')
  await tap('new')
  await page.getByLabel('商家', { exact: true }).selectOption({ label: '本地仓库' })
  await page.getByLabel('项目', { exact: true }).selectOption({ label: '试营业' })
  await notes.fill('第一批进货')
  await tap('key:5')
  await confirm()
  await closed()
  await appear(rows.filter({ hasText: '第一批进货' }))
  assert.deepEqual(books(), [original])
  pending.resolve()
  await settled()
  const ledger = () => books().find((b) => b.bookName === '二分店')
  assert.equal(books().length, 2)
  assert.equal(ledger().book.length, 1)
  const [entry] = ledger().book
  const budgetKey = entry.d.slice(0, 7) + '|0'
  assert.equal(entry.n, 500)
  assert.equal(entry.note, '第一批进货')
  assert.equal(ledger().merchants[entry.m], '本地仓库')
  assert.equal(ledger().projects[entry.j], '试营业')
  assert.equal(ledger().budgets[budgetKey], 60000)
  await appear(rows.filter({ hasText: entry.note }))

  // Acknowledging an edit should leave a newer, unsaved draft intact.
  const edit = hold()
  await rows.filter({ hasText: entry.note }).click()
  await page.locator('#layer [data-go^="edit:"]').click()
  await notes.fill('进货已核对')
  await tap('key:6')
  await confirm()
  await closed()
  await appear(rows.filter({ hasText: '进货已核对' }))
  assert.equal(await rows.locator('.trout').innerText(), '56.00')
  assert.deepEqual(ledger().book, [entry])
  await tap('new')
  await tap('key:8')
  await notes.fill('下一笔草稿')
  edit.resolve()
  await settled()
  assert.equal(await notes.inputValue(), '下一笔草稿')
  assert.equal(await page.locator('#amt').innerText(), '8')
  assert.deepEqual(ledger().book, [{ ...entry, n: 5600, note: '进货已核对' }])
  await tap('close')
  await tap('back')

  // A rejected budget change must restore the old target and leave the edit above alone.
  await tap('tab:设置')
  await tap('go:预算')
  const failure = hold(true)
  await setBudget(800, 744)
  assert.equal(ledger().budgets[budgetKey], 60000)
  failure.resolve()
  await dialog.waitFor()
  await dialog.locator('button').last().click()
  await settled()
  assert.equal(failure.attempts.length, 4)
  assert.ok(failure.attempts[0].request)
  assert.ok(failure.attempts.every((body) => body.op.type === 'budget'))
  assert.equal(new Set(failure.attempts.map((body) => body.request)).size, 1)
  assert.equal(await balance.innerText(), '544.00')
  assert.equal(ledger().budgets[budgetKey], 60000)
  assert.deepEqual(ledger().book, [{ ...entry, n: 5600, note: '进货已核对' }])
  assert.deepEqual(books().find((b) => b.id === original.id), original)
  assert.deepEqual(errors, [])
  console.log('新账本连续录入、商家与项目关联、改名、修改流水、保留编辑草稿及预算失败回滚检查通过。')
} finally {
  gate?.resolve()
  await browser?.close()
  await new Promise((resolve) => server.close(resolve))
  store.close()
  await rm(dir, { recursive: true, force: true })
}
