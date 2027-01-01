import test from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { randomUUID } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { service } from '../server/http.mjs'

const owner = { username: 'DemoShop', password: randomUUID(), name: '店主', bookName: '虚构门店' }
const staff = { username: 'demo_staff', password: randomUUID(), name: '小林' }
const save = (p, n = 2500) => ({ type: 'save', entry: { d: '2026-12-16', t: 0, c: '进货支出', n, a: 0, p } })
const invite = { type: 'invite', role: '成员' }

async function fixture(t) {
  const dir = await mkdtemp(join(tmpdir(), 'moneylog-http-'))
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
  async function restart(publicOrigin = '') {
    await stop()
    api = service({ dir, publicOrigin })
    api.server.listen(0, '127.0.0.1')
    await once(api.server, 'listening')
    base = 'http://127.0.0.1:' + api.server.address().port
  }
  // Each simulated browser or mobile client maintains independent sign-in state.
  function client(origin) {
    let cookie, token
    async function call(path, data, status = 200) {
      const headers = { 'X-MoneyLog': '1', Origin: origin || base }
      if (cookie) headers.Cookie = cookie
      if (token) headers.Authorization = 'Bearer ' + token
      if (data) headers['Content-Type'] = 'application/json'
      const res = await fetch(base + '/api/' + path, {
        method: data ? 'POST' : 'GET',
        headers,
        body: JSON.stringify(data),
      })
      const result = await res.json()
      assert.equal(res.status, status, path + ' ' + (result.error || ''))
      if (status >= 400) assert.ok(result.error)
      if (['login', 'setup', 'join'].includes(path) && status === 200) {
        const header = res.headers.get('set-cookie')
        if (origin === 'capacitor://localhost' || origin === 'https://localhost') {
          assert.equal(header, null)
          assert.equal(res.headers.get('access-control-allow-origin'), origin)
          assert.ok(result.token)
          token = result.token
        } else {
          assert.equal(result.token, undefined)
          assert.match(header, /HttpOnly/)
          assert.match(header, /SameSite=Strict/)
          if (origin?.startsWith('https:')) assert.match(header, /; Secure/)
          cookie = header.split(';')[0]
        }
      }
      // Retain credentials after logout to verify invalidation on the server.
      return result
    }
    return {
      call,
      state: () => call('state'),
      change: ({ id, version }, op, status, request = randomUUID()) =>
        call('change', { id, version, op, request }, status),
    }
  }
  await restart()
  return { client, restart, url: () => base }
}

test('空服务器仅在私有入口允许创建首个管理员', async (t) => {
  const { client, restart } = await fixture(t)
  const origin = 'https://money.example.com'
  await restart(origin)
  assert.equal((await client(origin).state()).setupRestricted, true)
  await client(origin).call('setup', owner, 403)
  await restart()
  assert.equal((await client().state()).setupRestricted, undefined)
  await client().call('setup', owner)
  await restart(origin)
  assert.deepEqual(await client(origin).state(), {setup: false, user: null, stamp: ''})
})

test('首次建账、会话注销、重启后登录并读取持久化的流水', async (t) => {
  const { client, restart, url } = await fixture(t)
  assert.deepEqual(await (await fetch(url() + '/health')).json(), { ok: true })
  const web = client()
  assert.deepEqual(await web.state(), { setup: true, user: null, stamp: '' })
  await web.call('stamp', undefined, 401)
  await web.call('setup', { ...owner, password: 'short' }, 422)
  const initial = await web.call('setup', owner)
  assert.equal(initial.user.username, owner.username.toLowerCase())
  assert.equal(initial.books[0].id, initial.selected)
  assert.deepEqual(initial.books[0].book, [])
  await client().call('setup', staff, 409)
  const saved = await web.change(initial.books[0], save(0))
  assert.equal((await web.call('stamp')).stamp, saved.stamp)
  await web.call('logout', {})
  assert.deepEqual(await web.state(), { setup: false, user: null, stamp: '' })
  await restart()
  const fresh = client()
  await fresh.call('login', { ...owner, password: randomUUID() }, 401)
  assert.deepEqual((await fresh.call('login', owner)).books, saved.books)
})

test('一次性邀请、成员限改本人流水、管理员恢复与停用成员', async (t) => {
  const { client } = await fixture(t)
  const admin = client(),
    member = client()
  const start = await admin.call('setup', owner)
  const invitation = await admin.change(start.books[0], invite)
  assert.ok(invitation.expires > Date.now())
  const joined = await member.call('join', { ...staff, code: invitation.code })
  assert.equal(joined.books[0].active, 1)
  assert.deepEqual(joined.books[0].roles, ['管理员', '成员'])
  await client().call('join', { ...staff, username: 'other', name: '小苏', code: invitation.code }, 422)

  const initial = (await admin.state()).books[0]
  const saved = await admin.change(initial, save(0))
  assert.notEqual((await member.call('stamp')).stamp, joined.stamp)
  const shared = (await member.state()).books[0]
  assert.deepEqual(shared.book, saved.books[0].book)
  const original = shared.book[0]
  await member.change(shared, { type: 'save', entry: { ...original, n: 3500 } }, 403)
  await member.change(shared, { type: 'remove', id: original.id }, 403)
  await member.change(shared, invite, 403)
  const added = (await member.change(shared, save(1))).books[0]
  const own = added.book.find((row) => row.p === 1)
  const edited = (await member.change(added, { type: 'save', entry: { ...own, n: 3200 } })).books[0]
  const removed = (await member.change(edited, { type: 'remove', id: own.id })).books[0]
  assert.deepEqual(removed.book, [original])
  assert.deepEqual(removed.trash, [])
  const deleted = (await admin.state()).books[0]
  assert.deepEqual(deleted.trash, [{ ...own, n: 3200 }])
  const restore = { type: 'restore', id: own.id }
  await member.change(removed, restore, 403)
  const restored = (await admin.change(deleted, restore)).books[0]
  assert.equal(restored.book.length, 2)
  const disabled = await admin.change(restored, { type: 'member', index: 1, role: '成员', enabled: false })
  assert.deepEqual((await member.state()).books, [])
  await member.change(disabled.books[0], save(1), 403)
})

test('已注册成员凭邀请加入另一账本，撤销、加入和重试均不影响原账本', async (t) => {
  const { client } = await fixture(t)
  const admin = client(),
    member = client()
  const start = await admin.call('setup', owner)
  const first = await admin.change(start.books[0], invite)
  const joined = await member.call('join', { ...staff, code: first.code })
  const created = await admin.change({}, { type: 'create', name: '二店' })
  const second = created.books.find((b) => b.id === created.selected)
  assert.deepEqual((await member.state()).books, joined.books)
  const pending = await admin.change(second, invite)
  const revoked = await admin.change(pending.books[1], { type: 'cancelInvites' })
  await member.change({}, { type: 'join', code: pending.code }, 422)
  const valid = await admin.change(revoked.books[1], { ...invite, role: '合伙人' })
  const request = randomUUID()
  const op = { type: 'join', code: valid.code }
  const result = await member.change({}, op, 200, request)
  assert.deepEqual(await member.change({}, op, 200, request), result)
  assert.equal(result.selected, second.id)
  assert.equal(result.books.length, 2)
  assert.deepEqual(result.books[0], joined.books[0])
  assert.equal(result.books[1].roles[1], '合伙人')
  await member.change(result.books[1], save(1), 403)
})

test('两个设备同时修改账本，冲突不会覆盖已提交的数据，重复提交只入账一次', async (t) => {
  const { client } = await fixture(t)
  const a = client(),
    b = client()
  const initial = await a.call('setup', owner)
  await b.call('login', owner)
  const book = initial.books[0]
  const request = randomUUID()
  const [saved, repeated] = await Promise.all([
    a.change(book, save(0), 200, request),
    b.change(book, save(0), 200, request),
  ])
  assert.deepEqual(repeated, saved)
  assert.equal(saved.books[0].book.length, 1)
  await b.change(book, save(0, 9000), 409)
  const current = await b.state()
  assert.deepEqual(current.books, saved.books)
  const retry = await b.change(current.books[0], save(0, 9000))
  assert.deepEqual(
    retry.books[0].book.map((row) => row.n),
    [2500, 9000],
  )
  assert.deepEqual((await a.state()).books, retry.books)
})

test('配置 HTTPS 后，iOS、Android 与网页端独立登录并同步同一账本', async (t) => {
  const { client, restart, url } = await fixture(t)
  const origins = ['capacitor://localhost', 'https://localhost']
  const start = await client().call('setup', owner)
  await client(origins[0]).call('state', undefined, 403)
  const site = 'https://money.example.com'
  await restart(site)
  const browser = client(site)
  await browser.call('setup', owner, 403)
  await browser.call('login', owner)
  let current = start.books[0]
  for (const origin of origins) {
    const preflight = await fetch(url() + '/api/change', {
      method: 'OPTIONS',
      headers: {
        Origin: origin,
        'Access-Control-Request-Method': 'POST',
        'Access-Control-Request-Headers': 'content-type,authorization,x-moneylog',
      },
    })
    assert.equal(preflight.status, 204)
    assert.equal(preflight.headers.get('access-control-allow-origin'), origin)
    assert.match(preflight.headers.get('access-control-allow-headers'), /Authorization/i)
    const mobile = client(origin)
    const login = await mobile.call('login', owner)
    assert.deepEqual(login.books, [current])
    current = (await mobile.change(current, save(0))).books[0]
    assert.deepEqual((await browser.state()).books, [current])
    await mobile.call('logout', {})
    assert.equal((await mobile.state()).user, null)
  }
})
