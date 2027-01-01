// Exercise the actual service worker, browser storage and sync API in fresh contexts.
// The two users and their SQLite files exist only for the duration of this test.
import { chromium } from 'playwright-core'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { randomUUID } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { service } from '../server/http.mjs'

const dir = await mkdtemp(join(tmpdir(), 'moneylog-offline-'))
const { store, server } = service({ dir, publicOrigin: '' })
const owner = { username: 'owner_demo', password: randomUUID(), name: '店主', bookName: '演示商店' }
const member = { username: 'mobile_demo', password: randomUUID(), name: '成员' }
const errors = []
let browser
try {
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const base = 'http://127.0.0.1:' + server.address().port
  browser = await chromium.launch({ channel: 'chrome', headless: true })
  const phone = await browser.newContext({
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
    timezoneId: 'UTC',
  })
  const desktop = await browser.newContext({ timezoneId: 'UTC' })
  const now = Date.now()
  const day = (ago) => new Date(now - ago * 86400000).toISOString().slice(0, 10)
  const setup = await store.authenticate('setup', owner)
  const admin = store.session(setup.key)
  const book = () => store.snapshot(admin).books[0]
  function change(op) {
    const { id, version } = book()
    return store.change(admin, { id, version, op, request: randomUUID() })
  }
  for (const [ago, note] of [
    [10, '超期的旧账'],
    [9, '第十天记录'],
    [0, '今日开销'],
  ])
    change({ type: 'save', entry: { d: day(ago), t: 0, c: '运费', a: 0, p: 0, n: 600, note } })
  const { code } = change({ type: 'invite', role: '成员' })
  const memberSession = await store.authenticate('join', { ...member, code })
  const { offlineKey } = store.snapshot(store.session(memberSession.key))

  async function open(context) {
    const page = await context.newPage()
    page.setDefaultTimeout(15000)
    page.on('pageerror', (err) => {
      errors.push(err.message)
      console.error(err.message)
    })
    await page.goto(base)
    return page
  }
  async function login(page, account, mode = 'login') {
    const form = page.locator('.au-' + mode)
    await form.locator('#au-username').fill(account.username)
    await form.locator('#au-password').fill(account.password)
    await form.locator('.au-submit').click()
  }
  const tap = (page, cmd) =>
    page
      .locator('[data-go="' + cmd + '"]')
      .first()
      .click()
  async function expense(page, amount, note, date) {
    await tap(page, 'new')
    if (date) await page.locator('.trsection [data-field="d"]').fill(date)
    await page.getByLabel('备注').fill(note)
    for (const digit of amount) await tap(page, 'key:' + digit)
    await tap(page, 'save')
    await page.locator('.trsection').waitFor({ state: 'detached' })
  }
  async function checkRecent(page) {
    const view = page.locator('#main .offline-view')
    await view.locator('[data-go="new"]').waitFor()
    const text = await view.innerText()
    assert.match(text, /第十天记录/)
    assert.match(text, /今日开销/)
    assert.doesNotMatch(text, /超期的旧账/)
    assert.doesNotMatch(text, /同步/)
  }
  const pending = (page, note) => page.locator('.offline-pending').getByText(note).first()
  const online = async (page) => {
    await phone.setOffline(false)
    await page.locator('.front').waitFor()
    assert.doesNotMatch(await page.locator('body').innerText(), /同步|已连接共享账本/)
  }
  const office = await open(desktop)
  await login(office, owner)
  await office.locator('.front').waitFor()
  let mobile = await open(phone)
  await login(mobile, member)
  await mobile.locator('.front').waitFor()
  await mobile.waitForFunction(() => !!navigator.serviceWorker.controller)
  await phone.setOffline(true)
  await checkRecent(mobile)

  // Pending transactions, even backdated ones, must outlive the ten-day cache.
  await expense(mobile, '23.5', '离线垫付', day(15))
  await pending(mobile, '离线垫付').waitFor()
  await expense(mobile, '6.12', '路上补货')
  await pending(mobile, '路上补货').waitFor()
  assert.equal(book().book.length, 3)
  const persisted = (await phone.storageState({ indexedDB: true })).origins
  assert.ok(persisted.some((row) => row.localStorage.length || row.indexedDB?.length))
  const storage = JSON.stringify(persisted)
  for (const privateValue of [
    member.password,
    offlineKey,
    '超期的旧账',
    '今日开销',
    '离线垫付',
    '路上补货',
  ])
    assert.ok(!storage.includes(privateValue), '密码、密钥或账本内容以明文保存在浏览器中')
  await mobile.close()
  // Closing the editor only acknowledges local persistence. Wait for the
  // server response before verifying the concurrent write on this device.
  await Promise.all([
    office.waitForResponse((res) => res.url() === base + '/api/change' && res.ok()),
    expense(office, '21', '门店同时记账'),
  ])
  assert.equal(book().book.length, 4)
  mobile = await open(phone)
  await mobile.locator('.au-offline').waitFor()
  assert.doesNotMatch(await mobile.locator('body').innerText(), /离线垫付|路上补货|今日开销/)
  await login(mobile, { ...member, password: randomUUID() }, 'offline')
  await mobile.locator('.au-offline #au-warning:not(:empty)').waitFor()
  assert.equal(await mobile.locator('.offline-view').count(), 0)
  await login(mobile, member, 'offline')
  await checkRecent(mobile)
  await pending(mobile, '离线垫付').waitFor()
  await pending(mobile, '路上补货').waitFor()
  await online(mobile)
  assert.equal(await mobile.locator('.off-notice').count(), 0)
  await office.waitForFunction(() => !writing && book.some((x) => x.note === '路上补货'))
  await tap(office, 'tab:流水')
  await office.locator('#results').getByText('路上补货').waitFor()
  const synced = book().book
  assert.equal(synced.length, 6)
  assert.deepEqual(
    synced
      .filter((e) => e.p === 1)
      .map((e) => [e.note, e.d, e.n])
      .sort(),
    [
      ['离线垫付', day(15), 2350],
      ['路上补货', day(0), 612],
    ].sort(),
  )
  assert.ok(synced.some((e) => e.note === '门店同时记账' && e.p === 0))
  assert.ok(synced.some((e) => e.note === '超期的旧账'))

  // Drop just the response after the server commits, then reopen and retry.
  let committedRequest
  await mobile.route(
    '**/api/change',
    async (route) => {
      const res = await route.fetch()
      if (res.ok()) committedRequest = route.request().postDataJSON().request
      await phone.setOffline(true)
      await route.abort('connectionfailed')
    },
    { times: 1 },
  )
  await expense(mobile, '8', '丢失回执')
  await pending(mobile, '丢失回执').waitFor()
  assert.ok(committedRequest)
  assert.equal(book().book.length, 7)
  await mobile.close()
  mobile = await open(phone)
  await login(mobile, member, 'offline')
  await checkRecent(mobile)
  await pending(mobile, '丢失回执').waitFor()
  assert.doesNotMatch(await mobile.locator('.offline-view').innerText(), /离线垫付/)
  const receipt = mobile.waitForResponse(
    (res) =>
      res.url() === base + '/api/change' &&
      res.ok() &&
      res.request().postDataJSON()?.request === committedRequest,
  )
  await Promise.all([online(mobile), receipt])
  await tap(mobile, 'tab:流水')
  await mobile.locator('#results').getByText('丢失回执').waitFor()
  assert.equal(book().book.filter((e) => e.note === '丢失回执').length, 1)
  await tap(mobile, 'back')

  // The first queued transaction is sealed on another device. It must not
  // block later entries. Reopening the ledger permits a manual retry.
  await phone.setOffline(true)
  await checkRecent(mobile)
  await expense(mobile, '3', '封账期间的补记', day(2))
  await expense(mobile, '4', '未封账期间的补记')
  change({ type: 'seal', lock: { title: '结算', from: day(2), to: day(2) } })
  await online(mobile)
  const warning = mobile.locator('.off-notice')
  await warning.click()
  assert.match(await warning.innerText(), /1 笔流水未入账/)
  await mobile
    .locator('.offline-pending')
    .getByText(/请先由管理员解封/)
    .waitFor()
  assert.equal(book().book.filter((e) => e.note === '封账期间的补记').length, 0)
  assert.equal(book().book.filter((e) => e.note === '未封账期间的补记').length, 1)
  change({ type: 'unseal', index: 0 })
  await tap(mobile, 'sync')
  await mobile.locator('.off-notice').waitFor({ state: 'detached' })
  assert.equal(book().book.filter((e) => e.note === '封账期间的补记').length, 1)

  // A new user never receives another account's pending queue. Restoring
  // the original session drains it once after the cookie has expired.
  await phone.setOffline(true)
  await checkRecent(mobile)
  await expense(mobile, '12', '换账号后继续')
  await phone.clearCookies()
  await phone.setOffline(false)
  await mobile.locator('.au-login').waitFor()
  await login(mobile, owner)
  await mobile.locator('.front').waitFor()
  assert.equal(await mobile.locator('.off-notice').count(), 0)
  assert.equal(book().book.filter((e) => e.note === '换账号后继续').length, 0)
  await tap(mobile, 'tab:设置')
  assert.doesNotMatch(await mobile.locator('body').innerText(), /同步/)
  await tap(mobile, 'syncInfo')
  assert.match(await mobile.locator('#layer').innerText(), /近 10 天/)
  assert.equal(await mobile.locator('[data-go=sync]').count(), 0)
  await tap(mobile, 'close')
  await tap(mobile, 'logout')
  await tap(mobile, 'logoutConfirm')
  await mobile.locator('.au-login').waitFor()
  // A slow automatic retry at login must not close a newly opened editor.
  const updates = mobile.waitForRequest(base + '/api/updates')
  const release = Promise.withResolvers()
  await mobile.route('**/api/updates', async (route) => {
    await release.promise
    await route.continue()
  }, { times: 1 })
  await login(mobile, member)
  await updates
  await tap(mobile, 'new')
  await mobile.getByLabel('备注').fill('编辑中')
  release.resolve()
  await mobile.waitForFunction(() => !checking)
  assert.equal(await mobile.getByLabel('备注').inputValue(), '编辑中')
  assert.doesNotMatch(await mobile.locator('body').innerText(), /同步/)
  const uploaded = mobile.waitForResponse((res) => res.url() === base + '/api/change' && res.ok())
  await tap(mobile, 'close')
  await uploaded
  await mobile.waitForFunction(() => !checking)
  await mobile.locator('.off-notice').waitFor({ state: 'detached' })
  assert.deepEqual(
    book()
      .book.filter((e) => e.note === '换账号后继续')
      .map((e) => e.p),
    [1],
  )

  await tap(mobile, 'tab:设置')
  await tap(mobile, 'logout')
  await tap(mobile, 'logoutConfirm')
  await mobile.locator('.au-login').waitFor()
  await phone.setOffline(true)
  await mobile.reload()
  await mobile.locator('.au-error, .au-login').waitFor()
  assert.equal(await mobile.locator('.au-offline, .offline-view').count(), 0)
  assert.doesNotMatch(await mobile.locator('body').innerText(), /路上补货|门店同时记账|丢失回执/)
  assert.deepEqual(errors, [])
  console.log(
    '通过离线浏览器检查，十日缓存、断网记账、重开解锁、并发补传、回执丢失去重、封账冲突、换账号隔离和退出清理均正常。',
  )
} finally {
  await browser?.close()
  await new Promise((resolve) => server.close(resolve))
  store.close()
  await rm(dir, { recursive: true, force: true })
}
