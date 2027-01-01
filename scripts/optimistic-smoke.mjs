// Hold writes at the browser boundary. The ledger must be usable while the first
// request is still blocked, even if it eventually fails or loses its response.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import { service } from '../server/http.mjs'

const dir = await mkdtemp(join(tmpdir(), 'moneylog-immediate-'))
const { store, server } = service({ dir, publicOrigin: '' })
const admin = { username: 'test_owner', password: randomUUID(), name: '小林', bookName: '临时账本' }
const account = { username: 'test_member', password: randomUUID(), name: '小陈' }
const errors = []
let browser
try {
  const owner = store.session((await store.authenticate('setup', admin)).key)
  const ledger = () => store.snapshot(owner).books[0]
  const change = (op) => {
    const { id, version } = ledger()
    return store.change(owner, { id, version, op, request: randomUUID() })
  }
  const { code } = change({ type: 'invite', role: '成员' })
  await store.authenticate('join', { ...account, code })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const base = 'http://127.0.0.1:' + server.address().port
  browser = await chromium.launch({ channel: 'chrome', headless: true })
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true })
  page.setDefaultTimeout(20000)
  page.on('pageerror', (error) => errors.push(error.message))
  const tap = (cmd) => page.locator('[data-go="' + cmd + '"]').first().click()
  await page.goto(base)
  await page.locator('#au-username').fill(account.username)
  await page.locator('#au-password').fill(account.password)
  await page.locator('.au-submit').click()
  await tap('tab:流水')

  const requests = []
  let plan
  function hold(matches, faults) {
    const { promise, resolve } = Promise.withResolvers()
    plan = { matches, faults, promise, attempts: [] }
    return resolve
  }
  await page.route('**/api/change', async (route) => {
    const body = route.request().postDataJSON()
    requests.push(body)
    if (!plan?.matches(body.op)) return route.continue()
    const step = plan.faults[plan.attempts.length]
    plan.attempts.push(body)
    await plan.promise
    if (step === 'lost') {
      // The DB commits successfully, but the browser never sees the receipt.
      const response = await route.fetch()
      if (!response.ok()) errors.push('写入失败 ' + response.status())
      return route.abort('connectionfailed')
    }
    if (step === 'network') return route.abort('connectionfailed')
    if (step === '503') return route.fulfill({ status: 503, json: { error: '临时不可用' } })
    return route.continue()
  })
  function checkAttempts(count) {
    const { attempts } = plan
    assert.equal(attempts.length, count)
    assert.ok(attempts[0].request)
    assert.equal(new Set(attempts.map((x) => x.request)).size, 1, '重试必须沿用同一操作编号')
  }
  const dialog = page.locator('dialog.ml-failure[open]')
  async function dismissFailure(operation, reason = /已重试 3 次/) {
    await dialog.waitFor()
    const title = operation === 'remove' ? '删除未确认，已恢复流水' : '这笔流水暂未入账'
    assert.equal(await dialog.locator('h2').innerText(), title)
    assert.match(await dialog.innerText(), reason)
    assert.doesNotMatch(await page.locator('#toast').innerText(), /已记录|已移除/)
    for (const [width, height] of [[1280, 800], [390, 844]]) {
      await page.setViewportSize({ width, height })
      const b = await dialog.boundingBox()
      assert.ok(b && b.x >= 0 && b.y >= 0 && b.x + b.width <= width && b.y + b.height <= height)
      if (process.env.MONEYLOG_SHOTS) {
        await page.screenshot({ path: join(process.env.MONEYLOG_SHOTS, operation + '-' + width + '.png') })
      }
    }
    await dialog.locator('button').last().click()
    await dialog.waitFor({ state: 'detached' })
  }
  async function income(note, amount) {
    await tap('new')
    await tap('kind:1')
    await page.getByLabel('备注').fill(note)
    for (const digit of amount) await tap('key:' + digit)
    await page.locator('.trmath [data-go=save]').click()
  }
  async function remove(note) {
    await page.locator('#results .trpart').filter({ hasText: note }).click()
    await page.locator('#layer [data-go^="delete:"]').click()
    await page.locator('#layer [data-go^="remove:"]').click()
  }
  async function displayed(amount, ...notes) {
    await page.locator('#layer > *').first().waitFor({ state: 'detached', timeout: 1200 })
    const summary = page.locator('#results .trsummary .trin')
    await summary.waitFor({ timeout: 1200 })
    assert.equal(await summary.innerText(), '收入 ' + amount)
    const actual = await page.locator('#results .trpart p').allTextContents()
    assert.deepEqual(actual.sort(), notes.sort())
  }
  async function settled() {
    await page.waitForFunction(() => !writing && !publishing && !outbox.some((item) => !item.error))
    assert.equal(await dialog.count(), 0)
  }

  const first = '到店收款'
  const second = '第二笔收款'
  const third = '临时入账'
  const stallAdd = hold((op) => op.entry?.note === first, ['lost', 'network', '503'])
  await income(first, '12.34')
  await displayed('12.34', first)
  assert.equal(ledger().book.length, 0)
  await income(second, '8')
  await displayed('20.34', first, second)
  assert.equal(ledger().book.filter((x) => x.note === first).length, 0)
  stallAdd()
  await settled()
  checkAttempts(4)
  assert.deepEqual(ledger().book.map((x) => x.n).sort((a, b) => a - b), [800, 1234])
  await displayed('20.34', first, second)

  // The failed delete must restore only its target, keeping a subsequent add.
  const failures = ['503', 'network', '503', '503']
  const stallDelete = hold((op) => op.type === 'remove', failures)
  await remove(first)
  await displayed('8.00', second)
  assert.equal(ledger().book.length, 2)
  await income(third, '3')
  await displayed('11.00', second, third)
  stallDelete()
  await dismissFailure('remove')
  await settled()
  checkAttempts(4)
  await displayed('23.34', first, second, third)
  assert.equal(ledger().book.length, 3)
  assert.equal(ledger().trash.length, 0)

  const stallFailedAdd = hold((op) => op.entry?.note === '失败收入', failures)
  await income('失败收入', '5')
  await displayed('28.34', first, second, third, '失败收入')
  stallFailedAdd()
  await dismissFailure('save')
  await settled()
  checkAttempts(4)
  await displayed('23.34', first, second, third)
  assert.equal(ledger().book.length, 3)

  // Losing a delete acknowledgement must not resurrect a committed deletion.
  const stallReceipt = hold((op) => op.type === 'remove', ['lost', 'lost', 'lost', 'lost'])
  await remove(first)
  await displayed('11.00', second, third)
  stallReceipt()
  await settled()
  checkAttempts(4)
  assert.deepEqual(ledger().trash.map((x) => x.note), [first])
  assert.deepEqual(ledger().book.map((x) => x.note).sort(), [second, third].sort())
  await displayed('11.00', second, third)

  // The owner changes this member to read-only while the write is in flight.
  const stallRevoked = hold((op) => op.entry?.note === '已降权', [])
  await income('已降权', '7')
  await displayed('18.00', second, third, '已降权')
  change({ type: 'member', role: '合伙人', index: 1, enabled: true })
  const rejected = page.waitForResponse((r) => r.url() === base + '/api/change' && r.status() === 403)
  stallRevoked()
  await rejected
  await dismissFailure('revoked', /当前身份不能修改账本/)
  await settled()
  checkAttempts(1)
  assert.equal(ledger().book.length, 2)
  assert.equal(new Set(requests.map((x) => x.request)).size, 7)
  assert.deepEqual(errors, [])
  console.log('即时收款与删除、连续录入、三次重试、回执去重、失败回滚和权限变化检查通过。')
} finally {
  await browser?.close()
  await new Promise((resolve) => server.close(resolve))
  store.close()
  await rm(dir, { recursive: true, force: true })
}
