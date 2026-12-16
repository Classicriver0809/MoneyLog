import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { openStore } from './store.mjs'

const mobileOrigins = ['capacitor://localhost', 'https://localhost']
const mime = { html: 'text/html', js: 'text/javascript', css: 'text/css', svg: 'image/svg+xml' }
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
export function service({ dir, publicOrigin = process.env.PUBLIC_ORIGIN || '' }) {
  if (publicOrigin && (new URL(publicOrigin).origin !== publicOrigin || !publicOrigin.startsWith('https://')))
    throw new Error('PUBLIC_ORIGIN 必须为 HTTPS 根地址，不含末尾斜杠')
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
      if (!path.startsWith('/api/')) {
        const file = ['/', '/demo', '/index.html'].includes(path) ? 'index.html' : path.slice(1)
        if (
          !['GET', 'HEAD'].includes(req.method) ||
          !/^(?:index\.html|src\/[a-z]+\.(?:css|js|svg))$/.test(file)
        )
          fail(404, '页面不存在')
        let content
        try {
          content = await readFile(new URL('../' + file, import.meta.url))
        } catch {
          fail(404, '页面不存在')
        }
        if (file === 'index.html' && path !== '/demo')
          content = content
            .toString()
            .replace('<html lang="zh-CN">', '<html lang="zh-CN" data-server>')
            .replace("connect-src 'none'", "connect-src 'self'")
        res.writeHead(200, { 'Content-Type': mime[file.split('.').pop()] + '; charset=utf-8' })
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
        return { ...store.snapshot(u), stamp: u ? store.stamp(u) : '', ...extra }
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
        return json({ stamp: store.stamp(u) })
      }
      if (req.method !== 'POST') fail(405, '不支持的请求')
      const body = await parseBody(req)
      if (['/api/login', '/api/setup', '/api/join'].includes(path)) {
        if (path === '/api/setup' && (publicOrigin || !local))
          fail(403, '首次创建管理员请从本机访问，并先不设置 PUBLIC_ORIGIN')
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
