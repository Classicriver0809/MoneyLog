// IndexedDB only holds encrypted rows. A password unlocks the per-account
// cache key offline. A valid server session provides the same key online.
let device = null,
  outbox = [],
  cacheWarning = '',
  cacheDay = '',
  lastSynced = 0
const offlineOrigin = () => apiBase || location.origin
const randomId = () =>
  Array.from(crypto.getRandomValues(new Uint8Array(16)), (n) => n.toString(16).padStart(2, '0')).join('')
async function deviceTransaction(mode, run) {
  const db = await new Promise((resolve, reject) => {
    const open = indexedDB.open('moneylog.offline.v1', 1)
    open.onupgradeneeded = () => {
      open.result.createObjectStore('copies', { keyPath: 'id' })
      open.result.createObjectStore('pending', { keyPath: 'id' }).createIndex('profile', 'profile')
    }
    open.onsuccess = () => resolve(open.result)
    open.onerror = () => reject(open.error)
  })
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(['copies', 'pending'], mode)
      tx.onabort = () => reject(tx.error || Error('设备上的登录状态已更改，请重新登录'))
      const result = run(tx.objectStore('copies'), tx.objectStore('pending'), tx)
      tx.oncomplete = () => resolve(result?.result)
    })
  } finally {
    db.close()
  }
}
const encodeText = (s) => new TextEncoder().encode(s)
async function passwordKey(password, salt) {
  const base = await crypto.subtle.importKey('raw', encodeText(password), 'PBKDF2', false, ['deriveKey'])
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt, iterations: 600000, hash: 'SHA-256' },
    base,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  )
}
function importOfflineKey(hex) {
  if (!/^[0-9a-f]{64}$/.test(hex)) throw Error('请升级服务器')
  return crypto.subtle.importKey(
    'raw',
    Uint8Array.from(hex.match(/../g), (s) => parseInt(s, 16)),
    'AES-GCM',
    false,
    ['encrypt', 'decrypt'],
  )
}
async function sealRow(key, id, value) {
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const bytes = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: encodeText(id) },
    key,
    encodeText(JSON.stringify(value)),
  )
  return { iv, bytes }
}
async function openRow(key, id, { iv, bytes }) {
  const data = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv, additionalData: encodeText(id) },
    key,
    bytes,
  )
  return JSON.parse(new TextDecoder().decode(data))
}
function recentBooks(books, end = date(new Date())) {
  const start = shift(end, -9)
  return books.map(
    ({
      id,
      version,
      bookName,
      people,
      roles,
      active,
      enabled,
      merchants,
      projects,
      simpleMode,
      closings,
      book,
    }) => ({
      id,
      version,
      bookName,
      people,
      roles,
      active,
      enabled,
      merchants,
      projects,
      simpleMode,
      closings,
      book: book.filter((x) => x.d >= start && x.d <= end),
      trash: [],
      logs: [],
      budgets: {},
    }),
  )
}
async function localProfiles() {
  const records = await deviceTransaction('readonly', (c) => c.getAll())
  return records.filter((r) => r.origin === offlineOrigin() && r.wrapper).sort((a, b) => b.at - a.at)
}
async function hasOfflineCopy() {
  try {
    return (await localProfiles()).length > 0
  } catch {
    return false
  }
}
async function prepareDevice(data, password) {
  const origin = offlineOrigin(),
    id = origin + '|' + data.syncId
  const key = await importOfflineKey(data.offlineKey)
  const prior = await deviceTransaction('readonly', (c) => c.get(id))
  const profile = { id, origin, key, epoch: prior?.epoch || randomId(), wrapper: prior?.wrapper }
  if (password) {
    const salt = crypto.getRandomValues(new Uint8Array(16))
    const wrapKey = await passwordKey(password, salt)
    profile.wrapper = {
      salt,
      ...(await sealRow(wrapKey, id + '|key|' + data.user.username, data.offlineKey)),
    }
    // Web sessions stay in the HttpOnly cookie. Only the native app needs
    // a password-protected copy of the session to reconnect after a restart.
    if (isMobile && data.token) profile.wrapper.session = await sealRow(wrapKey, id + '|session', data.token)
  }
  return profile
}
async function unlockOffline({ username, password }) {
  for (const profile of await localProfiles()) {
    const { id, wrapper, epoch, origin } = profile
    let hex, session
    try {
      const wrapKey = await passwordKey(password, wrapper.salt)
      hex = await openRow(wrapKey, id + '|key|' + username.toLowerCase(), wrapper)
      if (isMobile && wrapper.session) session = await openRow(wrapKey, id + '|session', wrapper.session)
    } catch {
      continue
    }
    const key = await importOfflineKey(hex)
    const data = await openRow(key, id, profile)
    if (data.user.username !== username.toLowerCase() || origin + '|' + data.syncId !== id) continue
    const account = { id, origin, epoch, wrapper, key }
    const waiting = await pendingRows(account)
    clearAccount()
    device = account
    bearer = session || ''
    signedIn = data.user
    syncId = data.syncId
    lastSynced = data.at
    outbox = waiting
    data.books = recentBooks(data.books)
    await cacheSnapshot(data)
    installSnapshot(data, true)
    return
  }
  throw Error('账号或密码不正确，或这台设备上没有该账号的副本')
}
async function cacheSnapshot({ user, syncId, books, stamp }, initial = false) {
  if (!device) return
  const account = device
  const { id, origin, epoch, wrapper, key } = account
  const day = date(new Date()),
    at = lastSynced
  try {
    const sealed = await sealRow(key, id, { user, syncId, stamp, at, books: recentBooks(books, day) })
    await deviceTransaction('readwrite', (copies, pending, tx) => {
      copies.get(id).onsuccess = ({ target: { result: old } }) => {
        if ((!old && !initial) || (old && old.epoch !== epoch)) return tx.abort()
        if (old?.at > at && !initial) return
        copies.put({ id, origin, epoch, wrapper: wrapper || old?.wrapper, at, ...sealed })
      }
    })
    if (device === account) cacheDay = day
  } catch {
    if (device === account) cacheWarning = '本机副本更新失败，请检查剩余空间'
  }
}
async function pendingRows(account = device) {
  if (!account) return []
  const rows = await deviceTransaction('readonly', (_, pending) =>
    pending.index('profile').getAll(account.id),
  )
  const decoded = await Promise.all(
    rows.map(async (row) => {
      const item = await openRow(account.key, row.id, row)
      if (
        row.id !== account.id + '|' + item.body.request ||
        account.id !== account.origin + '|' + item.body.syncId
      )
        throw Error('待同步记录不匹配')
      return item
    }),
  )
  return decoded.sort((a, b) => a.at - b.at)
}
async function storePending(item, update = false) {
  const account = device,
    id = account.id + '|' + item.body.request
  const row = { id, profile: account.id, ...(await sealRow(account.key, id, item)) }
  await deviceTransaction('readwrite', (copies, pending, tx) => {
    copies.get(account.id).onsuccess = ({ target: { result } }) => {
      if (result?.epoch !== account.epoch) return tx.abort()
      if (!update) pending.add(row)
      else
        pending.get(id).onsuccess = (e) => {
          if (e.target.result) pending.put(row)
        }
    }
  })
}
async function removePending(account, request) {
  await deviceTransaction('readwrite', (_, pending) => pending.delete(account.id + '|' + request))
  if (device === account) outbox = outbox.filter((x) => x.body.request !== request)
}
// Re-key dependent writes in the same transaction that retires the create request.
async function resolveLedger(account, parent, id) {
  const children = outbox.filter((x) => x.body.id === parent.temp)
  const rows = await Promise.all(children.map(async (item) => {
    const key = account.id + '|' + item.body.request
    const child = { ...item, body: { ...item.body, id } }
    return { id: key, profile: account.id, ...(await sealRow(account.key, key, child)) }
  }))
  await deviceTransaction('readwrite', (copies, pending, tx) => {
    copies.get(account.id).onsuccess = ({ target: { result } }) => {
      if (result?.epoch !== account.epoch) return tx.abort()
      for (const row of rows) {
        pending.get(row.id).onsuccess = (e) => {
          if (e.target.result) pending.put(row)
        }
      }
      pending.delete(account.id + '|' + parent.body.request)
    }
  })
  if (device !== account) return
  for (const child of children) child.body.id = id
  outbox = outbox.filter((x) => x !== parent)
}

async function forgetCopy(account) {
  if (!account) return
  await deviceTransaction('readwrite', (copies, pending, tx) => {
    pending.index('profile').count(account.id).onsuccess = (e) => {
      if (e.target.result) return tx.abort()
      copies.delete(account.id)
    }
  })
}

// The confirmed snapshot never contains local projections.
function pendingList() {
  if (!outbox.length) return ''
  return (
    '<section class="offline-pending"><h3>本机待确认 · ' +
    outbox.length +
    ' 笔</h3>' +
    outbox
      .map(({ body, name, error, previous, instant }) => {
        const x = body.op.entry || previous
        return (
          '<div class="off-row"><div class="between"><b>' +
          (x ? (previous ? '删除 · ' : '') + esc(x.c) : esc(operationName(body.op))) +
          '</b>' +
          (x ? trMoney(x) : '') +
          '</div>' +
          '<small>' +
          esc(name) +
          (x ? ' · ' + esc(x.d) + ' · ' + esc(accts[x.a]) : '') +
          '</small>' +
          (x?.note ? '<p>' + esc(x.note) + '</p>' : '') +
          '<div class="between"><span>' +
          esc(error || '等待服务器确认') +
          '</span>' +
          (instant && !error ? '' : btn('discardAsk:' + body.request, '放弃补传', 'off-danger')) +
          '</div></div>'
        )
      })
      .join('') +
    '</section>'
  )
}
function paintStorageWarning() {
  const failed = outbox.filter((item) => item.error).length
  if (failed || cacheWarning) {
    main.insertAdjacentHTML(
      'afterbegin',
      btn(
        'syncInfo',
        icon('swap', 17) +
          (failed ? failed + (outbox.some((x) => !x.body.op.entry) ? ' 项操作待核对' : ' 笔流水未入账，查看原因') : esc(cacheWarning)) +
          icon('right', 14),
        'off-notice',
      ),
    )
  }
}
function syncInfo() {
  stShow(
    '本机副本',
    '<p class="hint">' +
      esc(cacheWarning || (device?.wrapper ? '本机加密保留近 10 天流水。' : '重新登录后可启用离线解锁。')) +
      (outbox.length ? ' 退出登录前请处理完待确认的记录。' : '') +
      '</p>' +
      pendingList() +
      (outbox.some((x) => x.error || !x.instant) ? btn('sync', '重新提交', 'st-primary wide') : ''),
  )
}
function showOfflineView() {
  const end = date(new Date()),
    start = shift(end, -9),
    b = allBooks[currentBook]
  const list = b ? ordered().filter((x) => x.d >= start && x.d <= end) : []
  $('header').innerHTML =
    '<div class="bar"><h1>离线账本</h1>' + btn('sync', icon('swap', 16) + '重新连接', 'off-retry') + '</div>'
  $('nav').innerHTML = ''
  const canAdd = b && stRoleFor(active) !== '合伙人' && device?.wrapper && !cacheWarning
  main.innerHTML =
    '<section class="offline-view">' +
    '<div class="off-info"><div class="between"><strong>' +
    esc(b?.bookName || '我的账本') +
    '</strong>' +
    (allBooks.length > 1 ? btn('offlineBooks', '切换账本' + icon('down', 14), 'flex') : '') +
    '</div>' +
    '<p>数据截至 ' +
    new Date(lastSynced).toLocaleString('zh-CN') +
    '</p>' +
    '<p>' +
    esc(
      cacheWarning ||
        (!device?.wrapper
          ? '联网重新登录后可开启离线记账。'
          : '联网后可查看完整报表、编辑与退款。'),
    ) +
    '</p>' +
    (canAdd ? btn('new', icon('plus', 18) + '记一笔', 'act wide') : '') +
    '</div>' +
    pendingList() +
    '<h3>近 10 天流水</h3><p class="hint">' +
    start +
    ' 至 ' +
    end +
    '</p>' +
    (list.length
      ? list
          .map(
            (x) =>
              '<article class="off-row"><div class="flex">' +
              mark(x.c) +
              '<div class="grow"><b>' +
              esc(x.c) +
              '</b><p>' +
              esc(x.note) +
              '</p><small>' +
              md(x.d) +
              ' · ' +
              esc(people[x.p]) +
              ' · ' +
              esc(accts[x.a]) +
              (x.t === 2 ? ' → ' + esc(accts[x.b]) : '') +
              '</small></div>' +
              trMoney(x) +
              '</div></article>',
          )
          .join('')
      : empty('本机暂无近期流水')) +
    btn('lockOffline', '返回离线解锁页', 'off-lock') +
    '</section>'
}
async function discardPending(request) {
  writing = true
  ++revision
  try {
    await serializeLocal(() => removePending(device, request))
    closeSheet()
    if (currentBook === null && !unavailable)
      installSnapshot({ user: signedIn, syncId, stamp: lastStamp, books: [] })
    else repaintPending()
    toast('已移除本机记录')
  } catch {
    toast('操作失败，请重试')
  } finally {
    writing = false
  }
}
