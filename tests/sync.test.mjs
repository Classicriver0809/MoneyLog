import test from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { randomUUID } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { service } from '../server/http.mjs'

const owner = { username: 'sync_demo', password: randomUUID(), name: '店长', bookName: '测试门店' }
const staff = { username: 'staff_demo', password: randomUUID(), name: '店员' }
const save = (p = 0, n = 1300) => ({
  type: 'save',
  entry: { t: 0, c: '运费', d: '2026-12-05', time: '08:54', n, a: 0, p },
})
function change(state, op = save(state.books[0].active)) {
  const { id, version } = state.books[0]
  return { id, version, op, request: randomUUID(), actor: state.user.id, syncId: state.syncId }
}
const append = (state, op) => ({ ...change(state, op), append: true })
const versionsOf = (state) => ({
  syncId: state.syncId,
  versions: Object.fromEntries(state.books.map(({ id, version }) => [id, version])),
})

async function fixture(t) {
  const dir = await mkdtemp(join(tmpdir(), 'moneylog-sync-'))
  let api, base
  async function stop() {
    if (!api) return
    await new Promise((resolve) => api.server.close(resolve))
    api.store.close()
    api = undefined
  }
  t.after(async () => {
    await stop()
    await rm(dir, { recursive: true, force: true })
  })
  async function restart() {
    await stop()
    api = service({ dir, publicOrigin: '' })
    api.server.listen(0, '127.0.0.1')
    await once(api.server, 'listening')
    base = 'http://127.0.0.1:' + api.server.address().port
  }
  function client() {
    let cookie
    return async (path, data, status = 200) => {
      const headers = { 'X-MoneyLog': '1', 'Content-Type': 'application/json', Origin: base }
      if (cookie) headers.Cookie = cookie
      const res = await fetch(base + '/api/' + path, {
        method: data ? 'POST' : 'GET',
        headers,
        body: JSON.stringify(data),
      })
      const result = await res.json()
      assert.equal(res.status, status, path + ' ' + (result.error || ''))
      if (res.headers.has('set-cookie')) cookie = res.headers.get('set-cookie').split(';')[0]
      return result
    }
  }
  await restart()
  const admin = client()
  const initial = await admin('setup', owner)
  return { admin, initial, restart, client }
}

test('离线密钥只出现在已认证的完整快照中，按账号和数据库独立，重启和重新登录保持一致', async (t) => {
  const { admin, initial, restart, client } = await fixture(t)
  const { offlineKey } = initial
  assert.match(offlineKey, /^[0-9a-f]{64}$/)
  assert.notEqual(offlineKey, initial.syncId)
  const member = client()
  assert.ok(!Object.hasOwn(await member('state'), 'offlineKey'))
  await restart()
  assert.equal((await admin('state')).offlineKey, offlineKey)
  assert.ok(!Object.hasOwn(await admin('stamp'), 'offlineKey'))
  assert.ok(!Object.hasOwn(await admin('updates', versionsOf(initial)), 'offlineKey'))
  const invite = await admin('change', change(initial, { type: 'invite', role: '成员' }))
  assert.equal(invite.offlineKey, offlineKey)
  const joined = await member('join', { ...staff, code: invite.code })
  assert.match(joined.offlineKey, /^[0-9a-f]{64}$/)
  assert.notEqual(joined.offlineKey, offlineKey)
  await admin('logout', {})
  assert.ok(!Object.hasOwn(await admin('state'), 'offlineKey'))
  assert.equal((await admin('login', owner)).offlineKey, offlineKey)
  const other = await fixture(t)
  assert.notEqual(other.initial.offlineKey, offlineKey)
})

test('同步标识绑定数据库与账号，重启不变，换库或换人禁止补传和增量拉取', async (t) => {
  const { admin, initial, restart, client } = await fixture(t)
  assert.match(initial.syncId, /^[0-9a-f]{64}$/)
  assert.deepEqual(Object.keys(initial.user).sort(), ['id', 'name', 'username'])
  await restart()
  assert.equal((await admin('state')).syncId, initial.syncId)
  assert.equal((await admin('stamp')).syncId, initial.syncId)
  const other = await fixture(t)
  assert.deepEqual(other.initial.user, initial.user)
  assert.notEqual(other.initial.syncId, initial.syncId)
  await other.admin('change', append(initial), 401)
  await other.admin('change', change(initial), 401)
  await other.admin('updates', versionsOf(initial), 401)
  assert.deepEqual((await other.admin('state')).books[0].book, [])

  const member = client()
  const invite = await admin('change', change(initial, { type: 'invite', role: '成员' }))
  await member('updates', versionsOf(initial), 401)
  const joined = await member('join', { ...staff, code: invite.code })
  assert.notEqual(joined.syncId, initial.syncId)
  await member('updates', versionsOf(initial), 401)
  await member('change', { ...append(joined), syncId: initial.syncId }, 401)
  await member('change', { ...append(joined), actor: initial.user.id }, 401)
  await member('change', { ...append(joined), syncId: undefined }, 401)
  await member('change', { ...append(joined), actor: undefined }, 401)
  assert.deepEqual((await member('state')).books[0].book, [])
})

test('并发新增、丢失回执、重启及超过十天后重试都只入账一次，内容或目标账本变化则拒绝', async (t) => {
  const { admin, initial, restart, client } = await fixture(t)
  const phone = client()
  await phone('login', owner)
  const queued = append(initial)
  const unrelated = change(initial, save(0, 8100))
  const before = await admin('change', unrelated)
  await phone('change', { ...queued, request: unrelated.request }, 409)
  const [a, b] = await Promise.all([phone('change', queued), admin('change', queued)])
  assert.deepEqual(a, b)
  assert.equal(a.books[0].version, before.books[0].version + 1)
  assert.deepEqual(
    a.books[0].book.map((e) => e.n),
    [8100, 1300],
  )
  const reverse = Object.fromEntries(Object.entries(queued.op.entry).reverse())
  assert.deepEqual(await phone('change', { ...queued, op: { entry: reverse, type: 'save' } }), a)
  await phone('change', { ...queued, op: save(0, 1250) }, 409)
  await phone('change', { ...queued, append: false, version: a.books[0].version }, 409)
  const created = await admin('change', change(a, { type: 'create', name: '二店' }))
  await phone('change', { ...queued, id: created.selected }, 409)
  const removed = await admin('change', change(created, { type: 'remove', id: a.books[0].book[1].id }))
  await restart()
  const later = Date.now() + 25 * 86400000
  t.mock.method(Date, 'now', () => later)
  await phone('change', queued, 401)
  const login = await phone('login', owner)
  assert.equal(login.syncId, queued.syncId)
  assert.deepEqual(await phone('change', queued), removed)
  assert.equal(removed.books[0].book.length, 1)
  assert.equal(removed.books[0].trash.length, 1)
})

test('仅普通新增能跨旧版本提交，修改、删除、退款和未来版本均受限', async (t) => {
  const { admin, initial } = await fixture(t)
  const saved = await admin('change', append(initial))
  const original = saved.books[0].book[0]
  const changed = await admin('change', change(saved, save(0, 4200)))
  for (const op of [
    { type: 'save', entry: { ...original, n: 2100 } },
    { type: 'save', entry: { ...save().entry, n: -200, refId: original.id } },
    { type: 'remove', id: original.id },
    { type: 'rename', name: '新店' },
  ]) {
    await admin('change', append(changed, op), 400)
    await admin('change', change(saved, op), 409)
  }
  for (const key of ['id', 'refId']) {
    await admin('change', append(changed, { type: 'save', entry: { ...save().entry, [key]: null } }), 400)
  }
  await admin('change', { ...append(changed), append: 'true' }, 400)
  await admin('change', append(changed, save(0, -100)), 422)
  for (const version of [0, -1, 1.5, null, '1', changed.books[0].version + 1]) {
    await admin('change', { ...append(changed), version }, 409)
  }
  assert.deepEqual(await admin('state'), changed)
})

test('离线期间的封账、降权和停用立即生效，解除后可重新提交同一请求', async (t) => {
  const { admin, initial, client } = await fixture(t)
  const member = client()
  const invite = await admin('change', change(initial, { type: 'invite', role: '成员' }))
  const joined = await member('join', { ...staff, code: invite.code })
  const queued = append(joined)
  await member('change', append(joined, save(0)), 403)
  const lock = { title: '测试封账', from: '2026-12-01', to: '2026-12-31' }
  const sealed = await admin('change', change(await admin('state'), { type: 'seal', lock }))
  assert.match((await member('change', queued, 409)).error, /封账/)
  const reopened = await admin('change', change(sealed, { type: 'unseal', index: 0 }))
  const role = (role, enabled) => ({ type: 'member', index: 1, role, enabled })
  const readonly = await admin('change', change(reopened, role('合伙人', true)))
  await member('change', queued, 403)
  const disabled = await admin('change', change(readonly, role('成员', false)))
  await member('change', queued, 403)
  const lost = await member('updates', versionsOf(joined))
  assert.deepEqual(lost.ids, [])
  assert.deepEqual(lost.books, [])
  await admin('change', change(disabled, role('成员', true)))
  const saved = await member('change', queued)
  assert.equal(saved.books[0].book.length, 1)
  assert.equal(saved.books[0].book[0].p, 1)
})

test('增量读取只返回可见且版本变化的完整账本，成员不可读取回收站', async (t) => {
  const { admin, initial, client } = await fixture(t)
  const created = await admin('change', change(initial, { type: 'create', name: '二店' }))
  const delta = await admin('updates', versionsOf(initial))
  assert.deepEqual(
    delta.ids,
    created.books.map((b) => b.id),
  )
  assert.deepEqual(delta.books, [created.books[1]])
  assert.equal(delta.stamp, created.stamp)
  assert.equal(delta.syncId, initial.syncId)
  const unchanged = await admin('updates', versionsOf(created))
  assert.deepEqual(unchanged.books, [])
  assert.deepEqual(unchanged.ids, delta.ids)
  const forced = await admin('updates', { syncId: initial.syncId, versions: { [initial.selected]: 0 } })
  assert.deepEqual(forced.books, created.books)
  await admin('updates', { versions: {} }, 401)
  for (const versions of [null, [], { a: 0 }, { 1: -1 }, { 1: '2' }, { 1: 1.1 }]) {
    await admin('updates', { syncId: initial.syncId, versions }, 400)
  }
  const member = client()
  const invite = await admin('change', change(created, { type: 'invite', role: '成员' }))
  const joined = await member('join', { ...staff, code: invite.code })
  const saved = await admin('change', append(initial))
  const removed = await admin('change', change(saved, { type: 'remove', id: saved.books[0].book[0].id }))
  const updates = await member('updates', versionsOf(joined))
  assert.deepEqual(updates.ids, [initial.selected])
  assert.deepEqual(updates.books, (await member('state')).books)
  assert.deepEqual(updates.books[0].trash, [])
  const own = await admin('updates', versionsOf(created))
  assert.deepEqual(own.books, [removed.books[0]])
  assert.equal(own.books[0].trash.length, 1)
})
