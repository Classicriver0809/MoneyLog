import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { once } from 'node:events'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { androidUpdates } from '../server/android.mjs'
import { service } from '../server/http.mjs'

const base = 'https://api.github.com/repos/Classicriver0809/MoneyLog/releases'
const apk = Buffer.from('demo-apk')
const sha256 = createHash('sha256').update(apk).digest('hex')
function release(run = 5) {
  return {
    draft: false,
    prerelease: false,
    tag_name: 'v0.3.0-build.' + run,
    body: '## 更新内容\r\n可以自动检查更新\r\n## 其他\r\nAndroid versionCode 为 ' + (100000 + run),
    assets: [{ id: run, state: 'uploaded', name: 'MoneyLog.apk', digest: 'sha256:' + sha256, size: apk.length }],
  }
}
async function tempDir(t) {
  const dir = await mkdtemp(join(tmpdir(), 'moneylog-android-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  return dir
}

test('固定发布源，同一版本合并并发检查和下载，更新接口不转发客户端凭据', async (t) => {
  const dir = await tempDir(t)
  const requests = []
  const request = async (url, options) => {
    requests.push(String(url))
    assert.deepEqual(Object.keys(options.headers).sort(), ['Accept', 'User-Agent'])
    assert.ok(options.signal instanceof AbortSignal)
    if (url === base + '/latest') return Response.json(release())
    if (url === base + '/assets/5') return Response.redirect('https://release-assets.githubusercontent.com/demo')
    return new Response(apk)
  }
  const android = androidUpdates(dir, { request })
  const { server, store } = service({ dir, publicOrigin: '', android })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(async () => {
    await new Promise((resolve) => server.close(resolve))
    store.close()
  })
  const endpoint = 'http://127.0.0.1:' + server.address().port + '/updates/android'
  const get = (suffix = '', method = 'GET') => fetch(endpoint + suffix, {
    method, headers: { Origin: 'https://localhost', Authorization: 'fake', Cookie: 'fake' },
  })
  assert.equal((await get('/99.exe')).status, 404)
  assert.equal((await get('/100005.apk', 'POST')).status, 405)
  assert.equal(requests.length, 0)
  const results = await Promise.all([get(), get(), get('?source=test')])
  for (const res of results) {
    assert.equal(res.headers.get('Access-Control-Allow-Origin'), 'https://localhost')
    assert.deepEqual(await res.json(), {
      versionCode: 100005, version: '0.3.0-build.5', notes: '可以自动检查更新', size: apk.length, sha256,
    })
  }
  const files = await Promise.all([get('/100005.apk'), get('/100005.apk')])
  for (const file of files) {
    assert.equal(file.headers.get('Content-Type'), 'application/vnd.android.package-archive')
    assert.equal(Number(file.headers.get('Content-Length')), apk.length)
    assert.deepEqual(Buffer.from(await file.arrayBuffer()), apk)
  }
  assert.equal((await get('/100006.apk')).status, 404)
  const direct = await fetch(new URL('/MoneyLog.apk', endpoint), { redirect: 'error' })
  assert.equal(direct.headers.get('Content-Disposition'), 'attachment; filename="MoneyLog.apk"')
  assert.deepEqual(Buffer.from(await direct.arrayBuffer()), apk)
  assert.deepEqual(requests, [base + '/latest', base + '/assets/5', 'https://release-assets.githubusercontent.com/demo'])
})

test('公网定时预取，手机从本机缓存直下，GitHub 挂起时也不等待', async (t) => {
  const dir = await tempDir(t)
  const seed = androidUpdates(dir, {
    request: async url => url === base + '/latest' ? Response.json(release()) : new Response(apk),
  })
  await seed.current()
  const response = Promise.withResolvers()
  const started = Promise.withResolvers()
  let calls = 0
  const mirror = androidUpdates(dir, {
    request: async url => {
      calls++
      if (url === base + '/latest') return Response.json(release(6))
      started.resolve()
      return response.promise
    },
  })
  mirror.start()
  t.after(() => mirror.stop())
  await started.promise
  assert.equal((await mirror.current()).versionCode, 100005)
  assert.deepEqual((await mirror.apk()).payload, apk)
  assert.deepEqual((await mirror.apk(100005)).payload, apk)
  await assert.rejects(mirror.apk(100006), /not available yet/)
  assert.equal(calls, 2)
  response.resolve(new Response(apk))
  await t.waitFor(async () => assert.equal((await mirror.apk()).info.versionCode, 100006))
  assert.equal(calls, 2)
})

test('回源慢时只返回已就绪的版本，首次检查快速失败，后台校验完成即可下载', async (t) => {
  const dir = await tempDir(t)
  let clock = 0, run = 5, downloads = 0
  let started, response
  const updates = androidUpdates(dir, {
    now: () => clock,
    request: async (url) => {
      if (url === base + '/latest') return Response.json(release(run))
      downloads++
      started.resolve()
      return response.promise
    },
  })
  for (run of [5, 6]) {
    started = Promise.withResolvers()
    response = Promise.withResolvers()
    t.mock.timers.enable({ apis: ['setTimeout'] })
    const first = updates.current()
    await started.promise
    t.mock.timers.tick(1500)
    if (run === 5) await assert.rejects(first, /No verified release/)
    else {
      const cached = await first
      assert.equal(cached.versionCode, 100005)
      assert.equal(cached.preparing, true)
      assert.deepEqual((await updates.apk(100005)).payload, apk)
    }
    await assert.rejects(updates.apk(100000 + run), /not available yet/)
    t.mock.timers.reset()
    response.resolve(new Response(apk))
    await t.waitFor(async () => assert.equal((await updates.current()).versionCode, 100000 + run))
    assert.equal((await updates.current()).preparing, undefined)
    assert.deepEqual((await updates.apk(100000 + run)).payload, apk)
    clock += 300001
  }
  assert.equal(downloads, 2)
})

test('首次下载校验失败不发布版本，冷却后重新请求并校验', async (t) => {
  const dir = await tempDir(t)
  let clock = 0, downloads = 0
  const updates = androidUpdates(dir, {
    now: () => clock,
    request: async (url) => {
      if (url === base + '/latest') return Response.json(release())
      return new Response(++downloads === 1 ? Buffer.from('bad-data') : apk)
    },
  })
  await assert.rejects(updates.current())
  clock += 59999
  await assert.rejects(updates.current())
  assert.equal(downloads, 1)
  clock++
  assert.equal((await updates.current()).versionCode, 100005)
  assert.equal(downloads, 2)
})

test('回源超时或新版校验失败会保留旧版，重启后重新校验缓存，拒绝降级', async (t) => {
  const dir = await tempDir(t)
  let clock = 0, run = 5
  const updates = androidUpdates(dir, {
    now: () => clock,
    request: async (url) => {
      if (url === base + '/latest') return Response.json(release(run))
      return new Response(run === 6 ? Buffer.from('bad-data') : apk)
    },
  })
  await updates.apk(100005)
  run = 6
  clock += 300001
  await assert.rejects(updates.apk(100006))
  assert.equal((await updates.current()).versionCode, 100005)
  run = 4
  clock += 60001
  assert.equal((await updates.current()).versionCode, 100005)
  run = 7
  clock += 300001
  assert.equal((await updates.apk(100007)).info.versionCode, 100007)
  assert.equal(await updates.apk(100005), null)
  const offline = () => androidUpdates(dir, {
    request: async () => { throw new DOMException('timeout', 'TimeoutError') },
  })
  const restarted = offline()
  assert.equal((await restarted.current()).versionCode, 100007)
  assert.deepEqual((await restarted.apk(100007)).payload, apk)
  await writeFile(join(dir, 'android-updates', '100007.apk'), 'corrupt')
  await assert.rejects(offline().current())
})

test('忽略预发布、大小或版本错误的资产，不访问非 GitHub 重定向', async (t) => {
  const dir = await tempDir(t)
  const malformed = [
    { ...release(), prerelease: true },
    { ...release(), draft: true },
    { ...release(), body: 'Android versionCode 为 100001' },
    { ...release(), tag_name: 'v0.3.0' },
    { ...release(), assets: [{ ...release().assets[0], size: 2 ** 30 }] },
    { ...release(), assets: [{ ...release().assets[0], digest: null }] },
  ]
  for (const data of malformed) {
    const updates = androidUpdates(dir, { request: async () => Response.json(data) })
    await assert.rejects(updates.current())
  }
  const seen = []
  const updates = androidUpdates(dir, {
    request: async (url) => {
      seen.push(url)
      if (url === base + '/latest') return Response.json(release())
      return Response.redirect('https://example.com/other.apk')
    },
  })
  await assert.rejects(updates.apk(100005))
  await assert.rejects(updates.apk(100005))
  assert.deepEqual(seen, [base + '/latest', base + '/assets/5'])
})
