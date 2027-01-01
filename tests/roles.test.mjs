import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openStore } from '../server/store.mjs'

async function fixture(t, role) {
  const dir = await mkdtemp(join(tmpdir(), 'moneylog-roles-'))
  const store = openStore(dir)
  t.after(async () => {
    store.close()
    await rm(dir, { recursive: true, force: true })
  })
  const books = (user) => store.snapshot(user).books
  const change = (user, book, op) =>
    store.change(user, { id: book?.id, version: book?.version, op, request: randomUUID() })
  const first = await store.authenticate('setup', {
    username: 'shop', password: randomUUID(), name: '店主', bookName: '店铺',
  })
  const owner = store.session(first.key)
  const { code } = change(owner, books(owner)[0], { type: 'invite', role })
  const joined = await store.authenticate('join', {
    username: 'guest', password: randomUUID(), name: '小苏', code,
  })
  return { books, change, owner, guest: store.session(joined.key) }
}

const access = (index, role, enabled = true) => ({ type: 'member', index, role, enabled })
const expense = (p) => ({ type: 'save', entry: { d: '2026-12-16', t: 0, c: '运费', n: 500, a: 0, p } })

test('合伙人可独立建账，首个账本的管理员无权访问新账本，停用只影响原账本', async (t) => {
  const { books, change, owner, guest } = await fixture(t, '合伙人')
  change(owner, books(owner)[0], expense(0))
  const shared = books(guest)[0]
  assert.deepEqual(shared.book, books(owner)[0].book)
  assert.throws(() => change(guest, shared, expense(1)), { status: 403 })

  const { selected } = change(guest, null, { type: 'create', name: '家庭' })
  const own = books(guest).find((b) => b.id === selected)
  assert.deepEqual(own.people, [guest.name])
  assert.deepEqual(own.roles, ['管理员'])
  assert.deepEqual(own.book, [])
  change(guest, own, expense(0))
  const personal = books(guest).find((b) => b.id === selected)
  assert.deepEqual(books(owner).map((b) => b.id), [shared.id])
  const rename = { type: 'rename', name: '改名' }
  assert.throws(() => change(owner, personal, rename), { status: 403 })
  assert.throws(() => change(guest, shared, rename), { status: 403 })
  change(owner, books(owner)[0], access(1, '合伙人', false))
  assert.deepEqual(books(guest), [personal])
})

test('调任财务可改全账但不能恢复，调任管理员后仍不能停用账本主人或自己', async (t) => {
  const { books, change, owner, guest } = await fixture(t, '成员')
  const act = (user, op) => change(user, books(user)[0], op)
  act(owner, expense(0))
  const original = books(guest)[0].book[0]
  const edit = { type: 'save', entry: { ...original, n: 600 } }
  assert.throws(() => act(guest, edit), { status: 403 })
  act(owner, access(1, '财务'))
  act(guest, edit)
  assert.deepEqual(books(owner)[0].book, [edit.entry])
  act(guest, { type: 'remove', id: original.id })
  assert.deepEqual(books(guest)[0].trash, [])
  const restore = { type: 'restore', id: original.id }
  assert.throws(() => act(guest, restore), { status: 403 })
  assert.throws(() => act(guest, { type: 'invite', role: '成员' }), { status: 403 })
  act(owner, access(1, '管理员'))
  assert.deepEqual(books(guest)[0].trash, [edit.entry])
  act(guest, restore)
  assert.deepEqual(books(owner)[0].book, [edit.entry])
  for (const index of [0, 1]) {
    assert.throws(() => act(guest, access(index, '成员')), { status: 403 })
    assert.throws(() => act(guest, access(index, '管理员', false)), { status: 403 })
  }
})
