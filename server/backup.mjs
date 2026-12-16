import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto'
import {
  createReadStream,
  createWriteStream,
  linkSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { open } from 'node:fs/promises'
import { dirname, join, resolve, sep } from 'node:path'
import { backup, DatabaseSync } from 'node:sqlite'
import { pipeline } from 'node:stream/promises'
import { fileURLToPath } from 'node:url'

// Versioned file format: magic + 12-byte nonce + ciphertext + 16-byte GCM tag.
const magic = Buffer.from('MLBAK001')
const headerSize = magic.length + 12
const tagSize = 16
const privateDir = { recursive: true, mode: 0o700 }
const privateFile = { flags: 'wx', mode: 0o600, flush: true }
const archive = /^moneylog-\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d\.\d{3}Z-([a-f0-9]{16})-[a-f0-9]{12}\.mlbak$/
const initialized = (db) => !!db.prepare('SELECT 1 FROM users LIMIT 1').get()
const keyPath = (dir) => resolve(process.env.MONEYLOG_BACKUP_KEY_FILE || join(dir, 'backup.key'))

function readKey(path) {
  const stat = lstatSync(path)
  if (!stat.isFile() || stat.size !== 32) throw new Error('备份密钥必须是 32 字节的普通文件')
  if (process.platform !== 'win32' && stat.mode & 0o077) {
    throw new Error('备份密钥权限过宽，请设置为 600')
  }
  return readFileSync(path)
}

function backupKey(dir, out) {
  const path = keyPath(dir)
  mkdirSync(dirname(path), privateDir)
  const archivePath = realpathSync(out)
  for (const folder of [dir, dirname(path)]) {
    const source = realpathSync(folder)
    if (source === archivePath || source.startsWith(archivePath + sep)) {
      throw new Error('请将数据库和备份密钥保存在备份目录外')
    }
  }
  try {
    return readKey(path)
  } catch (err) {
    if (err.code !== 'ENOENT') throw err
  }
  if (readdirSync(out).some((name) => archive.test(name))) {
    throw new Error('已有备份但缺少密钥，请先找回原密钥')
  }
  // Multiple processes can start at once. Never replace a key another one wrote.
  try {
    writeFileSync(path, randomBytes(32), { mode: 0o600, flag: 'wx', flush: true })
  } catch (err) {
    if (err.code !== 'EEXIST') throw err
  }
  return readKey(path)
}

async function* encrypt(file, key) {
  const nonce = randomBytes(12)
  const header = Buffer.concat([magic, nonce])
  const cipher = createCipheriv('aes-256-gcm', key, nonce)
  cipher.setAAD(header)
  yield header
  for await (const chunk of createReadStream(file)) yield cipher.update(chunk)
  yield cipher.final()
  yield cipher.getAuthTag()
}

async function createBackup(db, dir) {
  if (!initialized(db)) throw new Error('请先创建管理员账号')
  const out = resolve(process.env.MONEYLOG_BACKUP_DIR || join(dir, 'backups'))
  mkdirSync(out, privateDir)
  const key = backupKey(dir, out)
  const keyId = createHash('sha256').update(key).digest('hex').slice(0, 16)
  const time = new Date().toISOString().replaceAll(':', '-')
  const name = `moneylog-${time}-${keyId}-${randomBytes(6).toString('hex')}.mlbak`
  const target = join(out, name)
  // Keep the unencrypted SQLite snapshot off the backup volume.
  const stage = mkdtempSync(join(dir, '.moneylog-snapshot-'))
  const snapshot = join(stage, 'snapshot.sqlite')
  const partial = join(out, '.' + name + '.partial')
  try {
    await backup(db, snapshot)
    await pipeline(encrypt(snapshot, key), createWriteStream(partial, privateFile))
    linkSync(partial, target)
  } finally {
    rmSync(stage, { recursive: true, force: true })
    rmSync(partial, { force: true })
  }
  // Rotate only complete snapshots encrypted by this key. Leave other files alone.
  const copies = readdirSync(out)
    .filter((file) => archive.exec(file)?.[1] === keyId)
    .sort()
  for (const file of copies.slice(0, -14)) rmSync(join(out, file), { force: true })
  return target
}

export function startBackups(db, dir) {
  let timer,
    running,
    stopped = false
  function tick() {
    running = run()
  }
  async function run() {
    let next = 10_000
    try {
      if (initialized(db)) {
        await createBackup(db, dir)
        next = 24 * 60 * 60_000
      }
    } catch (err) {
      next = 5 * 60_000
      console.error('MoneyLog 自动备份失败，5 分钟后重试', err.message)
    }
    if (!stopped) timer = setTimeout(tick, next).unref()
  }
  tick()
  return () => {
    stopped = true
    clearTimeout(timer)
    return running
  }
}

async function decrypt(file, key, path) {
  const input = await open(file, 'r')
  try {
    const { size } = await input.stat()
    const header = Buffer.alloc(headerSize)
    const tag = Buffer.alloc(tagSize)
    if (size <= headerSize + tagSize) throw new Error('备份文件不完整')
    await input.read(header, 0, headerSize, 0)
    await input.read(tag, 0, tagSize, size - tagSize)
    if (!header.subarray(0, magic.length).equals(magic)) throw new Error('无法识别备份格式')
    const decipher = createDecipheriv('aes-256-gcm', key, header.subarray(magic.length))
    decipher.setAAD(header)
    decipher.setAuthTag(tag)
    await pipeline(
      input.createReadStream({ start: headerSize, end: size - tagSize - 1 }),
      decipher,
      createWriteStream(path, privateFile),
    )
  } catch (err) {
    if (err.code) throw err
    throw new Error('备份验证失败，请检查密钥和文件完整性', { cause: err })
  } finally {
    await input.close()
  }
}

async function restore(dir, file, dest) {
  const key = readKey(keyPath(dir))
  mkdirSync(dest, privateDir)
  if (readdirSync(dest).length) throw new Error('恢复目录必须为空，未覆盖已有文件')
  const stage = mkdtempSync(join(dest, '.moneylog-restore-'))
  const path = join(stage, 'snapshot.sqlite')
  const target = join(dest, 'moneylog.sqlite')
  try {
    await decrypt(file, key, path)
    // Only open the database after GCM authentication, then commit in a single file.
    const db = new DatabaseSync(path)
    try {
      if (
        db.prepare('PRAGMA integrity_check').get().integrity_check !== 'ok' ||
        db.prepare('PRAGMA foreign_key_check').get() ||
        !initialized(db)
      ) {
        throw new Error('备份数据库校验失败')
      }
      db.exec('PRAGMA journal_mode=DELETE; BEGIN; DELETE FROM sessions; DELETE FROM invites; COMMIT;')
    } finally {
      db.close()
    }
    // Atomic publication without replacing a file created by a concurrent process.
    if (readdirSync(dest).length !== 1) throw new Error('恢复目录在操作期间发生变化')
    linkSync(path, target)
    return target
  } finally {
    rmSync(stage, { recursive: true, force: true })
  }
}

async function cli([cmd, file, dest, ...rest]) {
  const dir = resolve(
    process.env.DATA_DIR ||
      process.env.MONEYLOG_DATA_DIR ||
      fileURLToPath(new URL('../data/', import.meta.url)),
  )
  if (cmd === 'create' && file === undefined) {
    const db = new DatabaseSync(join(dir, 'moneylog.sqlite'), { readOnly: true, timeout: 5000 })
    try {
      return await createBackup(db, dir)
    } finally {
      db.close()
    }
  }
  if (cmd === 'restore' && file && dest && !rest.length) return restore(dir, file, resolve(dest))
  throw new Error('用法 node server/backup.mjs create 或 node server/backup.mjs restore <备份文件> <空目录>')
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    console.log(await cli(process.argv.slice(2)))
  } catch (err) {
    console.error('MoneyLog 备份操作失败', err.message)
    process.exitCode = 1
  }
}
