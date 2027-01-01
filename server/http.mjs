import { createServer } from 'node:http'
import { publicFiles } from './shell.mjs'
import { openStore } from './store.mjs'
import { androidUpdates } from './android.mjs'

const mobileOrigins = ['capacitor://localhost', 'https://localhost']
const mime = {
  html: 'text/html',
  js: 'text/javascript',
  css: 'text/css',
  svg: 'image/svg+xml',
  png: 'image/png',
  webmanifest: 'application/manifest+json',
}
function fail(status, message) {
  throw Object.assign(new Error(message), { status })
}
async function parseBody(req) {
  if (req.headers['content-type']?.split(';')[0] !== 'application/json') fail(415, '请提交 JSON 数据')
  let n = 0
  const chunks = []
  for await (const chunk of req) {
    n += chunk.length
    if (n > 32768) fail(413, '提交内容过长')
    chunks.push(chunk)
  }
  let data
  try {
    data = JSON.parse(Buffer.concat(chunks).toString())
  } catch {
    fail(400, '请求格式不正确')
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) fail(400, '请求格式不正确')
  return data
}
export function service({ dir, publicOrigin = process.env.PUBLIC_ORIGIN || '', android = androidUpdates(dir) }) {
  if (publicOrigin && (new URL(publicOrigin).origin !== publicOrigin || !publicOrigin.startsWith('https://')))
    throw new Error('PUBLIC_ORIGIN 必须为 HTTPS 根地址，不含末尾斜杠')
  const files = publicFiles()
  const store = openStore(dir)
  const rate = new Map()
  let inflight = 0
  function throttle(ip) {
    const now = Date.now()
    for (const [k, r] of rate) if (r.until <= now) rate.delete(k)
    let r = rate.get(ip) || { n: 0, until: now + 60000 }
    rate.set(ip, r)
    if (++r.n > 30 || inflight >= 6) fail(429, '登录请求较多，请稍后重试')
  }
  const server = createServer(async (req, res) => {
    const json = (data, status = 200) => {
      res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' })
      res.end(JSON.stringify(data))
    }
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('X-Frame-Options', 'DENY')
    res.setHeader('Referrer-Policy', 'no-referrer')
    try {
      const path = req.url.split('?')[0],
        host = req.headers.host || ''
      const local = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i.test(host)
      if (!local && (!publicOrigin || new URL(publicOrigin).host !== host))
        fail(403, '请使用本机地址或配置的域名')
      if (path === '/health') return json({ ok: true })
      const update = /^\/updates\/android(?:\/([1-9]\d{0,9})\.apk)?$/.exec(path)
      if (update || path === '/MoneyLog.apk') {
        if (!['GET', 'HEAD'].includes(req.method)) fail(405, '不支持的请求')
        if (req.headers.origin === 'https://localhost') {
          res.setHeader('Access-Control-Allow-Origin', 'https://localhost')
          res.setHeader('Vary', 'Origin')
        }
        try {
          if (update && !update[1]) return json(await android.current())
          const file = await android.apk(update ? Number(update[1]) : undefined)
          if (!file) fail(404, '版本已变更，请重新检查更新')
          res.writeHead(200, {
            'Content-Type': 'application/vnd.android.package-archive',
            'Content-Length': file.info.size,
            'Content-Disposition': 'attachment; filename="MoneyLog.apk"',
            'Cache-Control': 'no-store, no-transform',
          })
          return res.end(req.method === 'HEAD' ? undefined : file.payload)
        } catch (error) {
          if (error.status === 404) throw error
          fail(503, '暂时无法获取安卓更新，请稍后重试')
        }
      }
      if (!path.startsWith('/api/')) {
        const content = files.get(path)
        if (!['GET', 'HEAD'].includes(req.method) || content === undefined) fail(404, '页面不存在')
        const type = mime[path.split('.').pop()] || mime.html
        res.writeHead(200, {
          'Content-Type': type + (type === mime.png ? '' : '; charset=utf-8'),
          'Cache-Control': 'no-store, no-transform',
        })
        res.end(req.method === 'HEAD' ? undefined : content)
        return
      }
      const origin = req.headers.origin
      const mobile = mobileOrigins.includes(origin) && !!publicOrigin
      if (mobile) {
        res.setHeader('Access-Control-Allow-Origin', origin)
        res.setHeader('Vary', 'Origin')
        res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-MoneyLog')
        res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS')
        if (req.method === 'OPTIONS') {
          res.writeHead(204)
          res.end()
          return
        }
      } else if (origin && origin !== (publicOrigin || 'http://' + host)) fail(403, '请从账本服务地址打开')
      if (req.headers['x-moneylog'] !== '1') fail(400, '请使用 MoneyLog 客户端')
      const key = mobile
        ? req.headers.authorization?.match(/^Bearer ([A-Za-z0-9_-]{43})$/)?.[1]
        : req.headers.cookie?.match(/(?:^|;\s*)ml_session=([A-Za-z0-9_-]{43})(?:;|$)/)?.[1]
      const state = (token, extra = {}) => {
        const u = store.session(token)
        const state = store.snapshot(u)
        if (state.setup && publicOrigin) state.setupRestricted = true
        return { stamp: '', ...state, ...extra }
      }
      const setKey = (value) => {
        if (!mobile)
          res.setHeader(
            'Set-Cookie',
            'ml_session=' +
              value +
              '; HttpOnly; SameSite=Strict; Path=/; Max-Age=' +
              (value ? 604800 : 0) +
              (publicOrigin ? '; Secure' : ''),
          )
      }
      if (req.method === 'GET' && path === '/api/state') return json(state(key))
      if (req.method === 'GET' && path === '/api/stamp') {
        const u = store.session(key)
        if (!u) fail(401, '请重新登录')
        return json({ stamp: store.stamp(u), syncId: store.syncId(u) })
      }
      if (req.method !== 'POST') fail(405, '不支持的请求')
      const body = await parseBody(req)
      if (['/api/login', '/api/setup', '/api/join'].includes(path)) {
        if (path === '/api/setup' && (publicOrigin || !local))
          fail(403, '请使用服务器的私有初始化入口创建管理员，完成后回到此处登录')
        throttle(req.socket.remoteAddress)
        inflight++
        try {
          const result = await store.authenticate(path.slice(5), body)
          setKey(result.key)
          return json(
            state(result.key, { selected: result.selected, ...(mobile ? { token: result.key } : {}) }),
          )
        } finally {
          inflight--
        }
      }
      if (path === '/api/logout') {
        store.logout(key)
        setKey('')
        return json({ ok: true })
      }
      const user = store.session(key)
      if (!user) fail(401, '登录已过期，请重新登录')
      if (body.actor != null && body.actor !== user.id) fail(401, '当前登录账号已变化，请重新登录')
      if (path === '/api/updates') return json(store.updates(user, body))
      if (path === '/api/receipt') return json(state(key, { committed: store.hasReceipt(user, body) }))
      if (path === '/api/change') return json(state(key, store.change(user, body)))
      fail(404, '操作不存在')
    } catch (e) {
      if (!e.status) console.error('Request failed:', e.code || e.name)
      if (!res.headersSent)
        json({ error: e.status ? e.message : '服务暂时不可用，请稍后重试' }, e.status || 500)
    }
  })
  return { server, store }
}
