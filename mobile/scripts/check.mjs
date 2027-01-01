import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { createContext, runInContext } from 'node:vm'
import { web } from './web.mjs'
import { art } from './icons.mjs'
import { expireExports, saveMobileCSV } from './share.mjs'
import { androidGradle, androidVersion, iosProject } from './version.mjs'
import { latestBuild, updatePolicy } from './updates.mjs'

test.before(web)

test('Android checks use public HTTPS metadata only and discard untrusted download URLs', async () => {
  const origin = 'https://home.example'
  const data = {
    versionCode: 100006, version: '0.3.0-build.6', notes: '变更说明', size: 1024, sha256: 'a'.repeat(64),
  }
  const response = async (url, options) => {
    assert.equal(url, origin + '/updates/android')
    assert.equal(options.credentials, 'omit')
    assert.equal(options.headers, undefined)
    assert.equal(options.redirect, 'error')
    return Response.json({ ...data, url: 'https://unrelated.example/app.apk' })
  }
  assert.deepEqual(await latestBuild(origin, response), data)
  const pending = { ...data, preparing: true }
  assert.deepEqual(await latestBuild(origin, async () => Response.json(pending)), pending)
  await assert.rejects(latestBuild(origin, async () => new Response(null, { status: 503 })), /服务器暂时无法提供安装包/)
  for (const invalid of ['http://home.example', origin + '/extra', 'https://user@home.example']) {
    await assert.rejects(latestBuild(invalid, response), /服务器地址无效/)
  }
  for (const change of [
    { size: -1 }, { size: 67108865 }, { sha256: '' }, { versionCode: 1.1 }, { version: 'bad' },
  ]) {
    await assert.rejects(latestBuild(origin, async () => Response.json({ ...data, ...change })), /更新信息/)
  }
})

test('Android automated checks are daily and manual checks can revisit skipped builds', () => {
  const state = new Map()
  const storage = { getItem: (k) => state.get(k), setItem: (k, v) => state.set(k, v) }
  const policy = (day) => updatePolicy('https://home.example', storage, day)
  assert.ok(policy('Monday').due)
  policy('Monday').checked()
  assert.ok(!policy('Monday').due)
  assert.ok(policy('Tuesday').due)
  assert.ok(!policy('Tuesday').offer(5, 6, true))
  assert.ok(!policy('Tuesday').offer(6, 6, true))
  assert.ok(policy('Tuesday').offer(7, 6, false))
  policy('Tuesday').skip(7)
  assert.ok(!policy('Wednesday').offer(7, 6, false))
  assert.ok(policy('Wednesday').offer(7, 6, true))
  assert.ok(policy('Wednesday').offer(8, 6, false))
})

test('native upgrades keep the app ID, increase versionCode and are repeatable', () => {
  const original = 'applicationId "dev.moneylog.app"\nversionCode 1\nversionName "0.2.0"'
  const first = androidGradle(original, '0.3.0', '45')
  assert.equal(first, 'applicationId "dev.moneylog.app"\nversionCode 100045\nversionName "0.3.0-build.45"')
  assert.equal(androidGradle(first, '0.3.0', '45'), first)
  const next = androidGradle(first, '0.3.1', '46')
  assert.match(next, /versionCode 100046\nversionName "0\.3\.1-build\.46"/)
  assert.deepEqual(androidVersion('0.3.0'), { name: '0.3.0', code: 100000 })
  for (const run of ['-1', '1.1', 'a', '2100000000']) assert.throws(() => androidVersion('0.3.0', run))
  assert.throws(() => androidGradle('versionCode 1', '0.3.0', '45'))
  const ios = iosProject('MARKETING_VERSION = 1.0;\nMARKETING_VERSION = 0.2.0;', '0.3.0')
  assert.equal(ios, 'MARKETING_VERSION = 0.3.0;\nMARKETING_VERSION = 0.3.0;')
  assert.equal(iosProject(ios, '0.3.0'), ios)
})
test('packaged web client enables native mode and carries all required local assets', async () => {
  const client = await readFile('www/index.html', 'utf8')
  assert.match(client, /<html[^>]*data-mobile data-server>/)
  assert.match(client, /<head>/)
  assert.match(client, /href="mobile.css">\s*<\/head>/)
  assert.match(client, /src="share.js"><\/script>\s*<script src="src\//)
  assert.match(client, /src="src\/auth\.js"[\s\S]*src="src\/remote\.js"[\s\S]*src="src\/storage\.js"/)
  assert.match(await readFile('www/src/reports.js', 'utf8'), /saveMobileCSV\(/)
  assert.match(client, /connect-src 'self' https:;/)
  assert.match(client, /script-src 'self';/)
  for (const [, path] of client.matchAll(/(?:src|href)="([^"]+)"/g)) {
    assert.match(path, /^(?:src\/)?[a-zA-Z0-9_.-]+\.(css|js|svg)$/)
    assert.ok((await readFile('www/' + path)).length)
  }
  assert.match(await readFile('www/share.js', 'utf8'), /saveMobileCSV/)
  assert.match(await readFile('www/src/base.css', 'utf8'), /--safe-area-inset-top/)
})

test('packaged scripts start on the connection page and keep demo mode separate', async () => {
  const html = await readFile('www/index.html', 'utf8')
  for (const search of ['', '?demo=1']) {
    const elements = new Map()
    const document = {
      documentElement: { hasAttribute: (name) => html.includes(name) },
      getElementById(id) {
        if (!elements.has(id)) {
          elements.set(id, {
            id,
            style: {},
            value: '',
            innerHTML: '',
            elements: { namedItem: () => ({ value: '' }) },
            querySelectorAll: () => [],
            querySelector: () => null,
          })
        }
        return elements.get(id)
      },
      addEventListener() {},
      querySelectorAll: () => [],
    }
    const context = createContext({
      document,
      URL,
      URLSearchParams,
      location: { search, pathname: '/' },
      localStorage: { getItem: () => null },
      setInterval() {},
      setTimeout() {},
      clearTimeout() {},
      addEventListener() {},
    })
    context.window = context
    for (const [, src] of html.matchAll(/<script src="([^"]+)"/g)) {
      runInContext(await readFile('www/' + src, 'utf8'), context, { filename: src })
    }
    assert.equal(typeof context.saveMobileCSV, 'function')
    assert.equal(runInContext('onlineMode', context), !search)
    assert.equal(runInContext('isMobile', context), true)
    const main = document.getElementById('main').innerHTML
    if (search) assert.ok(runInContext('book.length', context) > 0)
    else assert.match(main, /连接你的服务器/)
  }
})

test('native configuration uses local web assets and HTTPS APIs, icons are valid PNG', async () => {
  const config = JSON.parse(await readFile('capacitor.config.json', 'utf8'))
  assert.equal(config.appId, 'dev.moneylog.app')
  assert.equal(config.server.url, undefined)
  assert.equal(config.server.cleartext, false)
  assert.equal(config.android.allowMixedContent, false)
  assert.equal(config.loggingBehavior, 'none')
  const png = art(192, 192)
  assert.equal(png.subarray(1, 4).toString(), 'PNG')
  assert.equal(png.readUInt32BE(16), 192)
})

test('CSV sharing preserves UTF-8 content and cleans up only old cached exports', async () => {
  const removed = []
  let exported, sent
  const storage = {
    readdir: async () => ({
      files: [
        { type: 'file', name: 'old.csv', mtime: 1 },
        { type: 'file', name: 'today.csv', mtime: Date.now() },
        { type: 'file', name: 'other.txt', mtime: 1 },
        { type: 'directory', name: 'folder.csv', mtime: 1 },
      ],
    }),
    deleteFile: async (options) => removed.push(options.path),
    writeFile: async (options) => {
      exported = options
      return { uri: 'file:///cache/' + options.path }
    },
  }
  const sharing = {
    share: async (options) => {
      sent = options
    },
  }
  const csv = '\ufeff收支,金额\r\n收入,3.25'
  await saveMobileCSV('本月/流水.csv', csv, storage, sharing)
  assert.equal(exported.data, csv)
  assert.equal(exported.directory, 'CACHE')
  assert.equal(exported.encoding, 'utf8')
  assert.match(exported.path, /^MoneyLogExports\/\d+-本月_流水\.csv$/)
  assert.deepEqual(sent.files, ['file:///cache/' + exported.path])
  await expireExports(storage)
  assert.deepEqual(removed, ['MoneyLogExports/old.csv'])
})
