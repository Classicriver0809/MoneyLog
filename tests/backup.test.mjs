import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { startBackups } from '../server/backup.mjs'
import { openStore } from '../server/store.mjs'

const script = fileURLToPath(new URL('../server/backup.mjs', import.meta.url))
const account = { username: 'demo', password: 'only-for-tests', name: '小明', bookName: '虚构备份测试' }
const files = (dir) => readdirSync(dir).filter((file) => file.endsWith('.mlbak'))

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'moneylog-backup-'))
  const data = join(root, 'data')
  const out = join(data, 'backups')
  const key = join(data, 'backup.key')
  const dest = join(root, 'recovered')
  const vars = ['DATA_DIR', 'MONEYLOG_DATA_DIR', 'MONEYLOG_BACKUP_DIR', 'MONEYLOG_BACKUP_KEY_FILE']
  const previous = new Map(vars.map((name) => [name, process.env[name]]))
  for (const name of vars) delete process.env[name]
  process.env.DATA_DIR = data
  let store
  t.after(() => {
    for (const [name, value] of previous) {
      if (value === undefined) delete process.env[name]
      else process.env[name] = value
    }
    store?.close()
    rmSync(root, { recursive: true, force: true })
  })
  store = openStore(data)
  function cli(...args) {
    return spawnSync(process.execPath, [script, ...args], { cwd: root, encoding: 'utf8' })
  }
  return { root, data, out, key, dest, store, cli }
}

test('在线创建加密备份，恢复账本与账号并注销所有会话和待用邀请', async (t) => {
  const { data, out, key, dest, store, cli } = fixture(t)
  const { key: session, selected } = await store.authenticate('setup', account)
  const user = store.session(session)
  store.change(user, {
    id: selected,
    version: 1,
    op: { type: 'invite', role: '成员' },
    request: 'invite-demo-0001',
  })
  store.change(user, {
    id: selected,
    version: 2,
    op: { type: 'save', entry: { d: '2026-02-21', t: 0, c: '运费', n: 2500, a: 0, p: 0 } },
    request: 'record-demo-0001',
  })
  const before = store.snapshot(user)
  assert.equal(store.db.prepare('SELECT count(*) AS n FROM invites').get().n, 1)
  const created = cli('create')
  assert.equal(created.status, 0, created.stderr)
  const file = created.stdout.trim()
  assert.equal(file, join(out, files(out)[0]))
  const encrypted = readFileSync(file)
  assert.equal(encrypted.includes(Buffer.from('SQLite format')), false)
  assert.equal(encrypted.includes(Buffer.from(account.bookName)), false)
  assert.equal(readFileSync(key).length, 32)
  if (process.platform !== 'win32') {
    for (const path of [key, file]) assert.equal(statSync(path).mode & 0o777, 0o600)
  }
  assert.ok(!readdirSync(data).some((name) => name.startsWith('.moneylog-')))
  const restored = cli('restore', file, dest)
  assert.equal(restored.status, 0, restored.stderr)
  assert.deepEqual(readdirSync(dest), ['moneylog.sqlite'])
  const recovered = openStore(dest)
  try {
    assert.ok(!recovered.session(session))
    assert.equal(recovered.db.prepare('SELECT count(*) AS n FROM invites').get().n, 0)
    const login = await recovered.authenticate('login', account)
    assert.deepEqual(recovered.snapshot(recovered.session(login.key)), before)
    assert.ok(store.session(session))
    assert.equal(store.db.prepare('SELECT count(*) AS n FROM invites').get().n, 1)
    assert.equal(cli('restore', file, dest).status, 1)
    assert.ok(recovered.session(login.key))
  } finally {
    recovered.close()
  }
})

test('新安装等待初始账号，十秒后首次备份，随后每日执行且可以停止', async (t) => {
  const { data, out, key, store, cli } = fixture(t)
  assert.equal(cli('create').status, 1)
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const stop = startBackups(store.db, data)
  t.mock.timers.tick(10_000)
  assert.equal(existsSync(out), false)
  assert.equal(existsSync(key), false)
  await store.authenticate('setup', account)
  t.mock.timers.tick(10_000)
  await stop()
  assert.equal(files(out).length, 1)
  t.mock.timers.tick(86_400_000)
  assert.equal(files(out).length, 1)

  const restart = startBackups(store.db, data)
  // Let SQLite and the stream finish before advancing only the timer clock.
  await new Promise((resolve, reject) => {
    const end = Date.now() + 5000
    const poll = () => {
      if (files(out).length === 2) return resolve()
      if (Date.now() > end) return reject(new Error('未创建启动备份'))
      setImmediate(poll)
    }
    poll()
  })
  t.mock.timers.tick(86_400_000)
  await restart()
  assert.equal(files(out).length, 3)
})

test('密文被修改或密钥错误时不发布明文，拒绝覆盖非空目录和现有数据库', async (t) => {
  const { root, data, out, key, dest, store, cli } = fixture(t)
  await store.authenticate('setup', account)
  await startBackups(store.db, data)()
  const file = join(out, files(out)[0])
  const bytes = readFileSync(file)
  bytes[100] ^= 1
  const modified = join(root, 'modified.mlbak')
  writeFileSync(modified, bytes)
  assert.equal(cli('restore', modified, dest).status, 1)
  assert.deepEqual(readdirSync(dest), [])
  const original = readFileSync(key)
  writeFileSync(key, randomBytes(32))
  assert.equal(cli('restore', file, dest).status, 1)
  assert.deepEqual(readdirSync(dest), [])
  writeFileSync(key, original)
  writeFileSync(join(dest, 'moneylog.sqlite'), 'preserve')
  assert.equal(cli('restore', file, dest).status, 1)
  assert.equal(readFileSync(join(dest, 'moneylog.sqlite'), 'utf8'), 'preserve')
  assert.equal(cli('restore', file, data).status, 1)
  rmSync(key)
  assert.equal(cli('create').status, 1)
  assert.equal(existsSync(key), false)
})

test('自定义密钥和备份目录仅轮换当前密钥的十四份快照，并保留无关文件', async (t) => {
  const { root, data, key, dest, store, cli } = fixture(t)
  delete process.env.DATA_DIR
  process.env.MONEYLOG_DATA_DIR = data
  const out = join(root, 'external')
  const customKey = join(root, 'keys', 'secure.key')
  process.env.MONEYLOG_BACKUP_DIR = out
  process.env.MONEYLOG_BACKUP_KEY_FILE = customKey
  mkdirSync(out)
  writeFileSync(join(out, 'untouched.txt'), 'preserve')
  await store.authenticate('setup', account)
  for (let i = 0; i < 16; i++) await startBackups(store.db, data)()
  assert.equal(files(out).length, 14)
  assert.equal(readdirSync(out).length, 15)
  assert.equal(existsSync(key), false)
  assert.equal(readFileSync(customKey).length, 32)
  assert.equal(cli('restore', join(out, files(out)[0]), dest).status, 0)
  if (process.platform !== 'win32') {
    chmodSync(customKey, 0o644)
    assert.equal(cli('create').status, 1)
  }
  process.env.MONEYLOG_BACKUP_KEY_FILE = join(out, 'backup.key')
  assert.equal(cli('create').status, 1)
})

test('自动备份失败后记录错误并在五分钟后重试', async (t) => {
  const { data, out, store } = fixture(t)
  await store.authenticate('setup', account)
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const log = t.mock.method(console, 'error', () => {})
  process.env.MONEYLOG_BACKUP_KEY_FILE = join(out, 'backup.key')
  const stop = startBackups(store.db, data)
  // The configuration error is reported on the next promise turn.
  await Promise.resolve()
  assert.equal(log.mock.callCount(), 1)
  assert.match(log.mock.calls[0].arguments[0], /5 分钟后重试/)
  delete process.env.MONEYLOG_BACKUP_KEY_FILE
  t.mock.timers.tick(299_999)
  assert.deepEqual(readdirSync(out), [])
  t.mock.timers.tick(1)
  await stop()
  assert.equal(files(out).length, 1)
})
