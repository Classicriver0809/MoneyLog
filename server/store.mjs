import { DatabaseSync } from 'node:sqlite'
import { mkdirSync } from 'node:fs'
import { join as joinPath } from 'node:path'
import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto'
import { promisify } from 'node:util'
import { createLedger, applyOperation } from './ledger.mjs'

const derive = promisify(scrypt)
const hash = (key) => createHash('sha256').update(key).digest('hex')
const random = () => randomBytes(32).toString('base64url')
const roles = ['管理员', '成员', '合伙人', '财务']
const day = 86400000
const ensure = (ok, status, message) => {
  if (!ok) throw Object.assign(new Error(message), { status })
}
async function passwordKey(password, salt) {
  return derive(password, salt, 64, { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 })
}
function credentials({ username, password }) {
  ensure(
    typeof username === 'string' && /^[a-zA-Z0-9_]{3,32}$/.test(username),
    422,
    '账号须为 3 至 32 位字母、数字或下划线',
  )
  ensure(
    typeof password === 'string' && password.trim().length >= 10 && password.length <= 128,
    422,
    '密码须为 10 至 128 个字符',
  )
  return username.toLowerCase()
}
export function openStore(dir) {
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  const db = new DatabaseSync(joinPath(dir, 'moneylog.sqlite'))
  db.exec(`PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000; PRAGMA synchronous=FULL;
 CREATE TABLE IF NOT EXISTS users(id INTEGER PRIMARY KEY, username TEXT NOT NULL UNIQUE, name TEXT NOT NULL, salt TEXT NOT NULL, pwhash BLOB NOT NULL);
 CREATE TABLE IF NOT EXISTS sessions(digest TEXT PRIMARY KEY,user INTEGER REFERENCES users(id),expires INTEGER NOT NULL);
 CREATE TABLE IF NOT EXISTS ledgers(id INTEGER PRIMARY KEY,version INTEGER NOT NULL DEFAULT 1,data TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS members(ledger INTEGER REFERENCES ledgers(id), user INTEGER REFERENCES users(id), position INTEGER, role TEXT NOT NULL, enabled INTEGER DEFAULT 1, PRIMARY KEY(ledger,user), UNIQUE(ledger,position));
 CREATE TABLE IF NOT EXISTS invites(digest TEXT PRIMARY KEY,ledger INTEGER REFERENCES ledgers(id),role TEXT,expires INTEGER,creator INTEGER REFERENCES users(id));
 CREATE TABLE IF NOT EXISTS receipts(ledger INTEGER,user INTEGER,request TEXT,at INTEGER,PRIMARY KEY(ledger,user,request));`)
  const one = (sql, ...args) => db.prepare(sql).get(...args)
  const all = (sql, ...args) => db.prepare(sql).all(...args)
  const run = (sql, ...args) => db.prepare(sql).run(...args)
  const atomic = (fn) => {
    db.exec('BEGIN IMMEDIATE')
    try {
      const value = fn()
      db.exec('COMMIT')
      return value
    } catch (err) {
      db.exec('ROLLBACK')
      throw err
    }
  }
  const first = () => !one('SELECT id FROM users LIMIT 1')
  function session(key) {
    return key
      ? one(
          'SELECT u.id,u.username,u.name FROM users u JOIN sessions s ON u.id=s.user WHERE s.digest=? AND s.expires>?',
          hash(key),
          Date.now(),
        )
      : null
  }
  function issue(id) {
    const key = random()
    run('DELETE FROM sessions WHERE expires<=?', Date.now())
    run('DELETE FROM invites WHERE expires<=?', Date.now())
    run('DELETE FROM receipts WHERE at<?', Date.now() - day * 7)
    run('INSERT INTO sessions VALUES (?,?,?)', hash(key), id, Date.now() + day * 7)
    return key
  }
  function create(user, name) {
    const ledger = createLedger(name)
    const id = run('INSERT INTO ledgers(data) VALUES(?)', JSON.stringify(ledger)).lastInsertRowid
    run("INSERT INTO members(ledger,user,position,role) VALUES(?,?,0,'管理员')", id, user)
    return id
  }
  function roster(id) {
    return all(
      'SELECT m.position,m.role,m.enabled,m.user,u.name FROM members m JOIN users u ON u.id=m.user WHERE m.ledger=? ORDER BY m.position',
      id,
    )
  }
  function read(id, user) {
    ensure(Number.isSafeInteger(id), 400, '账本编号无效')
    const row = one(
      'SELECT l.data,l.version,m.position FROM ledgers l JOIN members m ON m.ledger=l.id WHERE l.id=? AND m.user=? AND m.enabled=1',
      id,
      user,
    )
    ensure(row, 403, '你没有此账本的访问权限')
    const members = roster(id)
    return {
      ...JSON.parse(row.data),
      id,
      version: row.version,
      active: row.position,
      people: members.map((x) => x.name),
      roles: members.map((x) => x.role),
      enabled: members.map((x) => !!x.enabled),
    }
  }
  function write(b) {
    const { people, roles, active, enabled, id, version, ...data } = b
    run('UPDATE ledgers SET data=?,version=version+1 WHERE id=?', JSON.stringify(data), id)
  }
  function join(user, code) {
    ensure(typeof code === 'string' && code.length <= 100, 400, '请输入邀请码')
    const digest = hash(code.trim().toUpperCase())
    const invite = one('SELECT * FROM invites WHERE digest=? AND expires>?', digest, Date.now())
    ensure(invite, 422, '邀请码无效或已过期，请向管理员索取新码')
    const id = invite.ledger
    const b = read(id, invite.creator)
    ensure(b.roles[b.active] === '管理员', 403, '邀请人已失去管理权限')
    const list = roster(id)
    const prev = list.find((x) => x.user === user)
    ensure(!prev?.enabled, 409, '你已加入此账本')
    const name = one('SELECT name FROM users WHERE id=?', user).name
    ensure(!list.some((m) => m.name === name && m.user !== user), 409, '账本内已有同名成员，请更换显示名称')
    if (prev) run('UPDATE members SET enabled=1,role=? WHERE ledger=? AND user=?', invite.role, id, user)
    else
      run(
        'INSERT INTO members (ledger,user,position,role) VALUES(?,?,?,?)',
        id,
        user,
        list.length,
        invite.role,
      )
    run('DELETE FROM invites WHERE digest=?', digest)
    b.logs.unshift(new Date().toISOString() + ' · ' + name + ' 加入账本 · ' + invite.role)
    write(b)
    return id
  }
  async function authenticate(mode, body) {
    const username = credentials(body)
    if (mode === 'login') {
      const row = one('SELECT * FROM users WHERE username=?', username)
      const key = await passwordKey(body.password, row?.salt || random())
      ensure(row && timingSafeEqual(row.pwhash, key), 401, '账号或密码不正确')
      return { key: issue(row.id) }
    }
    ensure(
      typeof body.name === 'string' && /^[A-Za-z0-9\u4e00-\u9fff]{1,10}$/.test(body.name),
      422,
      '请输入有效的显示名称',
    )
    const salt = random(),
      key = await passwordKey(body.password, salt)
    return atomic(() => {
      if (mode === 'setup') ensure(first(), 409, '管理员已经创建，请登录')
      else ensure(mode === 'join' && !first(), 403, '需要有效邀请')
      ensure(!one('SELECT id FROM users WHERE username=?', username), 409, '账号已存在，请登录或更换账号')
      const id = run(
        'INSERT INTO users(username,name,salt,pwhash) VALUES(?,?,?,?)',
        username,
        body.name,
        salt,
        key,
      ).lastInsertRowid
      const selected = mode === 'setup' ? create(id, body.bookName) : join(id, body.code)
      return { key: issue(id), selected }
    })
  }
  function snapshot(user) {
    if (!user) return { setup: first(), user: null }
    const ids = all('SELECT ledger FROM members WHERE user=? AND enabled=1 ORDER BY ledger', user.id)
    return {
      user,
      books: ids.map(({ ledger }) => {
        const b = read(ledger, user.id)
        if (b.roles[b.active] !== '管理员') b.trash = []
        return b
      }),
    }
  }
  function stamp(user) {
    return (
      user.id +
      ':' +
      all(
        'SELECT ledger,version FROM members JOIN ledgers ON ledger=ledgers.id WHERE user=? AND enabled=1 ORDER BY ledger',
        user.id,
      )
        .map((r) => r.ledger + '-' + r.version)
        .join(',')
    )
  }
  function change(user, { id, version, op, request }) {
    return atomic(() => {
      ensure(typeof request === 'string' && /^[a-z0-9-]{16,64}$/i.test(request), 400, '缺少操作编号')
      ensure(op && typeof op.type === 'string', 400, '请提供账本操作')
      if (op.type === 'create' || op.type === 'join') {
        const seen = one('SELECT ledger FROM receipts WHERE user=? AND request=?', user.id, request)
        if (seen) return { selected: seen.ledger }
        const selected = op.type === 'create' ? create(user.id, op.name) : join(user.id, op.code)
        run('INSERT INTO receipts VALUES(?,?,?,?)', selected, user.id, request, Date.now())
        return { selected }
      }
      const b = read(id, user.id)
      if (one('SELECT 1 FROM receipts WHERE ledger=? AND user=? AND request=?', id, user.id, request))
        return {}
      ensure(b.version === version, 409, '账本已有更新，本次修改未提交，请核对最新数据再操作。')
      const admin = b.roles[b.active] === '管理员'
      let response = {}
      if (op.type === 'invite') {
        ensure(admin && roles.includes(op.role), 403, '请由管理员指定有效角色')
        const code = randomBytes(12).toString('hex').toUpperCase()
        const expires = Date.now() + day
        run('INSERT INTO invites VALUES(?,?,?,?,?)', hash(code), id, op.role, expires, user.id)
        response = { code, expires }
        b.logs.unshift(new Date().toISOString() + ' · ' + user.name + ' 生成一次性邀请 · ' + op.role)
      } else if (op.type === 'member') {
        ensure(admin, 403, '仅管理员可操作')
        const pos = op.index
        ensure(
          Number.isInteger(pos) && pos > 0 && pos < b.people.length && pos !== b.active,
          403,
          '不能修改账本主人或本人',
        )
        ensure(roles.includes(op.role) && typeof op.enabled === 'boolean', 422, '成员设置无效')
        const member = roster(id)[pos]
        run(
          'UPDATE members SET role=?,enabled=? WHERE ledger=? AND position=?',
          op.role,
          +op.enabled,
          id,
          pos,
        )
        run('DELETE FROM invites WHERE ledger=? AND creator=?', id, member.user)
        b.logs.unshift(
          new Date().toISOString() +
            ' · ' +
            user.name +
            ' 调整 ' +
            b.people[pos] +
            ' · ' +
            (op.enabled ? op.role : '已停用'),
        )
      } else if (op.type === 'cancelInvites') {
        ensure(admin, 403, '仅管理员可操作')
        run('DELETE FROM invites WHERE ledger=?', id)
        b.logs.unshift(new Date().toISOString() + ' · ' + user.name + ' 取消所有待使用邀请')
      } else applyOperation(b, b.active, op)
      write(b)
      run('INSERT INTO receipts VALUES(?,?,?,?)', id, user.id, request, Date.now())
      return response
    })
  }
  return {
    db,
    session,
    authenticate,
    snapshot,
    stamp,
    change,
    logout: (key) => run('DELETE FROM sessions WHERE digest=?', hash(key || '')),
    close: () => db.close(),
  }
}
