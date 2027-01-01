import { createHash, randomUUID } from 'node:crypto'
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

const releases = 'https://api.github.com/repos/Classicriver0809/MoneyLog/releases'
const maxSize = 64 * 1024 * 1024
const headers = { 'User-Agent': 'MoneyLog-updates', Accept: 'application/vnd.github+json' }

function metadata(release) {
  const tag = /^v(\d+\.\d+\.\d+-build\.([1-9]\d{0,9}))$/.exec(release.tag_name)
  const apk = release.assets?.find((a) => a.name === 'MoneyLog.apk')
  if (!tag || release.draft !== false || release.prerelease !== false || apk?.state !== 'uploaded')
    throw Error('Missing stable APK')
  const versionCode = 100000 + Number(tag[2])
  const { id, size, digest } = apk
  if (
    versionCode > 2100000000 ||
    !Number.isSafeInteger(id) || id < 1 ||
    !Number.isSafeInteger(size) || size < 1 || size > maxSize ||
    !/^sha256:[a-f0-9]{64}$/.test(digest)
  ) throw Error('Invalid asset metadata')
  const body = (release.body || '').replaceAll('\r', '')
  const declared = body.match(/Android versionCode 为 (\d+)/)
  if (declared && Number(declared[1]) !== versionCode) throw Error('Version mismatch')
  const notes = body.split(/^## 更新内容[ \t]*$/m)[1]?.split(/^#{1,6} /m)[0].trim().slice(0, 1200)
  return {
    versionCode,
    version: tag[1],
    notes: notes || 'MoneyLog 安卓正式版更新',
    sha256: digest.slice(7),
    size,
  }
}

async function bytes(response, limit) {
  if (response.status !== 200 || Number(response.headers.get('content-length')) > limit) {
    await response.body?.cancel()
    throw Error('Invalid release response')
  }
  let length = 0
  const chunks = []
  for await (const chunk of response.body) {
    length += chunk.length
    if (length > limit) throw Error('Oversized response')
    chunks.push(chunk)
  }
  return Buffer.concat(chunks, length)
}

function verify(info, payload) {
  if (info.size !== payload.length || createHash('sha256').update(payload).digest('hex') !== info.sha256)
    throw Error('APK integrity mismatch')
}

async function download(request, id, info) {
  const options = {
    // Slow connections to the release host need time. Phones never wait for this transfer.
    signal: AbortSignal.timeout(15 * 60 * 1000), redirect: 'manual',
    headers: { ...headers, Accept: 'application/octet-stream' },
  }
  let res = await request(releases + '/assets/' + id, options)
  if (res.status === 302) {
    await res.body?.cancel()
    const asset = new URL(res.headers.get('location'))
    if (asset.origin !== 'https://release-assets.githubusercontent.com' || asset.username || asset.password)
      throw Error('Unexpected release mirror')
    res = await request(asset, options)
  }
  const payload = await bytes(res, info.size)
  verify(info, payload)
  return payload
}

async function publish(path, data) {
  const tmp = path + '.' + randomUUID()
  try {
    await writeFile(tmp, data, { mode: 0o600, flag: 'wx' })
    await rename(tmp, path)
  } finally {
    await rm(tmp, { force: true })
  }
}

// Only the verified package and its manifest survive a restart. Never use a
// URL, header or file name supplied by a phone when contacting GitHub.
export function androidUpdates(dir, { request = fetch, now = Date.now } = {}) {
  const folder = join(dir, 'android-updates')
  const index = join(folder, 'release.json')
  const file = (code) => join(folder, code + '.apk')
  let ready, saved, refresh, pendingCode, interval, nextCheck = 0
  async function restore() {
    try {
      const release = JSON.parse(await readFile(index, 'utf8'))
      const info = metadata(release)
      const payload = await readFile(file(info.versionCode))
      verify(info, payload)
      saved = { info, payload }
    } catch {
      // First use or incomplete disk cache: fetch a fresh verified copy.
    }
  }
  async function check() {
    try {
      const res = await request(releases + '/latest', {
        headers, signal: AbortSignal.timeout(8000), redirect: 'error',
      })
      const release = JSON.parse((await bytes(res, 512 * 1024)).toString())
      const info = metadata(release)
      if (!saved || info.versionCode > saved.info.versionCode) {
        pendingCode = info.versionCode
        await cache({ info, release })
      }
      pendingCode = undefined
      nextCheck = now() + 300000
    } catch {
      nextCheck = now() + 60000
    }
  }
  function refreshCache() {
    if (refresh || now() < nextCheck) return refresh
    // All callers share a short wait. A slow GitHub transfer keeps running
    // after that deadline, without tying up any phone's download request.
    let timer
    const deadline = new Promise((resolve) => { timer = setTimeout(resolve, 1500) })
    const job = check().finally(() => {
      clearTimeout(timer)
      refresh = null
    })
    refresh = Promise.race([job, deadline])
    return refresh
  }
  async function current() {
    await (ready ??= restore())
    if (!interval) await refreshCache()
    if (!saved) throw Error('No verified release available')
    return pendingCode ? { ...saved.info, preparing: true } : saved.info
  }
  // On public servers only the scheduled job contacts GitHub. Requests read
  // the last verified package even if the upstream is slow or offline.
  function start() {
    if (interval) return
    const tick = async () => {
      await (ready ??= restore())
      if (interval) await refreshCache()
    }
    interval = setInterval(tick, 60000)
    interval.unref()
    void tick()
  }
  function stop() {
    clearInterval(interval)
    interval = undefined
  }
  async function cache({ info, release }) {
    const asset = release.assets.find((a) => a.name === 'MoneyLog.apk')
    const payload = await download(request, asset.id, info)
    await mkdir(folder, { recursive: true, mode: 0o700 })
    await publish(file(info.versionCode), payload)
    await publish(index, JSON.stringify(release))
    const previous = saved
    saved = { info, payload }
    if (previous) await rm(file(previous.info.versionCode), { force: true }).catch(() => {})
  }
  async function apk(code) {
    await (ready ??= restore())
    if (!interval && (!saved || (code && saved.info.versionCode !== code))) await refreshCache()
    if (saved && (code === undefined || saved.info.versionCode === code)) return saved
    if (!saved || code === pendingCode) throw Error('Release not available yet')
    return null
  }
  return { current, apk, start, stop }
}
