import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openStore } from '../server/store.mjs'
import { applyOperation, createLedger } from '../server/ledger.mjs'

const period = '2026-11'
const share = {
  type: 'shareProfit', period, mode: 'ledger', rounding: 'remainder',
  projects: [{ name: '补录', income: 500, expense: 120 }],
  partners: [{ member: 0, ratio: 1.5 }, { member: 1, ratio: 0.5 }],
}
const manual = {
  ...share, mode: 'manual', rounding: 'last',
  partners: [{ name: '甲', income: 10, expense: 0, ratio: 1 }, { name: '', income: 0, expense: 2000, ratio: 2 }],
}
const unshare = { type: 'unshareProfit', period }
const save = (p, n, fields = {}) => ({
  type: 'save', entry: { d: period + '-20', a: 0, p, n, t: 0, c: '运费', ...fields },
})

async function setup(t) {
  const dir = await mkdtemp(join(tmpdir(), 'moneylog-profit-share-'))
  const store = openStore(dir)
  t.after(async () => {
    store.close()
    await rm(dir, { recursive: true, force: true })
  })
  const books = (user) => store.snapshot(user).books
  const change = (user, op, ledger = books(user)[0], request = randomUUID()) =>
    store.change(user, { id: ledger.id, version: ledger.version, op, request, actor: user.id, syncId: store.syncId(user) })
  const first = await store.authenticate('setup', {
    username: 'owner', password: randomUUID(), name: '店主', bookName: '测试店铺',
  })
  const owner = store.session(first.key)
  const { code } = change(owner, { type: 'invite', role: '成员' })
  const joined = await store.authenticate('join', {
    username: 'guest', password: randomUUID(), name: '店员', code,
  })
  return { owner, guest: store.session(joined.key), books, change, store }
}

test('分享保留指定版本的成员收支，重试不重复写入，新流水不改变已分享结果', async (t) => {
  const { owner, guest, change, books, store } = await setup(t)
  change(owner, save(0, 7500, { t: 1, c: '服务收入' }))
  change(guest, save(1, 1050))
  change(guest, save(1, -50, { refId: 2 }))
  change(owner, save(0, 200, { t: 2, c: '转账', b: 1 }))
  change(owner, save(0, 1500, { d: '2026-10-23' }))
  const before = books(owner)[0]
  assert.deepEqual(before.profitShares, [])
  const request = randomUUID()
  change(owner, share, before, request)
  const after = books(owner)[0]
  assert.equal(after.version, before.version + 1)
  assert.deepEqual(after.book, before.book)
  assert.equal(after.serial, before.serial)
  assert.equal(after.logs.length, before.logs.length + 1)
  const [published] = after.profitShares
  assert.ok(Number.isSafeInteger(published.at) && published.at > 0)
  assert.equal(published.author, owner.name)
  assert.deepEqual(published.projects, share.projects)
  assert.deepEqual(published.partners, [
    { name: owner.name, member: 0, count: 1, income: 7500, expense: 0, ratio: 1.5 },
    { name: guest.name, member: 1, count: 2, income: 0, expense: 1000, ratio: 0.5 },
  ])
  assert.deepEqual(store.updates(guest, {
    syncId: store.syncId(guest), versions: { [before.id]: before.version },
  }).books[0].profitShares, [published])
  change(owner, share, before, request)
  assert.deepEqual(books(owner)[0], after)
  change(guest, save(1, 550))
  assert.deepEqual(books(guest)[0].profitShares, [published])
  assert.throws(() => change(owner, share, after), { status: 409 })
  assert.throws(() => change(owner, unshare, after), { status: 409 })
  change(owner, share)
  assert.equal(books(guest)[0].profitShares.length, 1)
  assert.equal(books(guest)[0].profitShares[0].partners[1].expense, 1550)
})

test('账本间分享隔离，管理员与财务可覆盖或撤回当月分享，其他成员只能查看', async (t) => {
  const { owner, guest, change, books, store } = await setup(t)
  const role = (role, enabled = true) => change(owner, { type: 'member', index: 1, role, enabled })
  const request = randomUUID()
  change(owner, share, books(owner)[0], request)
  change(owner, { type: 'create', name: '私人账本' })
  const personal = books(owner)[1]
  assert.deepEqual(personal.profitShares, [])
  assert.throws(() => change(owner, manual, personal, request), { status: 409 })
  assert.throws(() => change(guest, manual, personal), { status: 403 })
  change(owner, manual, personal)
  for (const label of ['成员', '合伙人']) {
    role(label)
    assert.equal(books(guest).length, 1)
    assert.equal(books(guest)[0].profitShares[0].mode, 'ledger')
    for (const op of [share, manual, unshare]) assert.throws(() => change(guest, op), { status: 403 })
  }
  role('财务')
  change(guest, manual)
  const [published] = books(owner)[0].profitShares
  assert.equal(published.author, guest.name)
  assert.equal(published.mode, 'manual')
  assert.deepEqual(published.partners, manual.partners)
  change(guest, { ...manual, period: '2026-10' })
  change(guest, unshare)
  assert.deepEqual(books(owner)[0].profitShares.map((s) => s.period), ['2026-10'])
  assert.equal(books(owner)[1].profitShares[0].period, period)
  assert.throws(() => change(owner, unshare), { status: 409 })
  role('财务', false)
  assert.deepEqual(books(guest), [])
  assert.deepEqual(store.updates(guest, { syncId: store.syncId(guest), versions: {} }).books, [])
  assert.throws(() => change(guest, manual, books(owner)[0]), { status: 403 })
})

test('旧账本可直接分享，拒绝伪造的月度金额、成员、无效份额和额外字段', () => {
  const book = createLedger('旧账本')
  delete book.profitShares
  book.people = ['甲', '乙']
  book.roles = ['管理员', '成员']
  applyOperation(book, 0, share)
  const before = structuredClone(book)
  const [a, b] = share.partners
  for (const change of [
    { period: '2026-13' }, { mode: 'other' }, { rounding: 'bad' }, { author: '他人' },
    { partners: [] }, { partners: [b, a] }, { partners: [a, a] },
    { partners: [{ ...a, income: 1 }, b] }, { partners: [a, { ...b, name: '丙' }] },
    { partners: [{ ...a, ratio: -1 }, b] }, { partners: [{ ...a, ratio: 0.00001 }, b] },
    { partners: [{ ...a, ratio: 0 }, { ...b, ratio: 0 }] },
    { partners: [{ ...a, ratio: '2' }, b] },
    { projects: [{ name: '', income: 1.1, expense: 2 }] },
    { projects: [{ name: '错', income: 0, expense: -1 }] },
    { ...manual, partners: [{ ...manual.partners[0], name: 'a'.repeat(33) }] },
    { ...manual, partners: [{ ...manual.partners[0], member: 0 }] },
    { ...unshare, period: '2026-00' },
  ]) {
    assert.throws(() => applyOperation(book, 0, { ...share, ...change }), (e) => [400, 409, 422].includes(e.status))
    assert.deepEqual(book, before)
  }
})
