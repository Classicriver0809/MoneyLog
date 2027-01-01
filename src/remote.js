const serverKey = 'moneylog.server.v1'
let apiBase = '',
  bearer = '',
  signedIn = null,
  lastStamp = '',
  syncId = '',
  writing = false,
  checking = false,
  revision = 0,
  unsent = null,
  unavailable = false
function setServerBase(value) {
  const server = new URL(value)
  if (server.protocol !== 'https:' || server.origin !== value) throw Error('请填写 HTTPS 根地址')
  apiBase = server.origin
  bearer = ''
  try {
    localStorage.setItem(serverKey, apiBase)
  } catch {}
}

async function remoteRequest(path, body, timeout = 15000) {
  if (isMobile && !apiBase) throw Error('请先选择服务器')
  const headers = { 'X-MoneyLog': '1' }
  if (body) headers['Content-Type'] = 'application/json'
  if (isMobile && bearer) headers.Authorization = 'Bearer ' + bearer
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeout)
  try {
    const res = await fetch(apiBase + path, {
      method: body ? 'POST' : 'GET',
      headers,
      body: body ? JSON.stringify(body) : undefined,
      redirect: 'error',
      credentials: isMobile ? 'omit' : 'same-origin',
      cache: 'no-store',
      signal: controller.signal,
    })
    const payload = await res.json()
    if (!res.ok) throw Object.assign(Error(payload.error || '服务暂时不可用'), { status: res.status })
    return payload
  } catch (err) {
    if (err.status) throw err
    if (controller.signal.aborted) throw Error('连接账本服务超时，请重试')
    throw Error('无法连接账本服务，请检查网络或服务器地址')
  } finally {
    clearTimeout(timer)
  }
}
function clearAccount() {
  document.querySelectorAll('dialog.ml-failure').forEach((dialog) => dialog.remove())
  ++revision
  signedIn = null
  device = null
  syncId = cacheDay = cacheWarning = ''
  outbox = []
  lastSynced = 0
  bearer = lastStamp = ''
  unsent = null
  unavailable = false
  currentBook = null
  allBooks = []
  people = roles = merchants = projects = trash = logs = book = historyStack = []
  active = serial = 0
  bookName = ''
  view = '首页'
  filter = {}
  rpReset()
  rpEx = {}
  closeSheet()
  $('toast').textContent = ''
}
async function acceptSession(data, password) {
  clearAccount()
  if (!data.user) return renderAuth(data.setup ? 'setup' : 'login')
  bearer = data.token || ''
  if (!data.syncId || !data.offlineKey) return renderAuth('error', '请先将账本服务器升级到 0.3 或更高版本')
  syncId = data.syncId
  lastSynced = Date.now()
  try {
    device = await prepareDevice(data, password)
    await cacheSnapshot(data, true)
    outbox = await pendingRows()
  } catch {
    cacheWarning = '本机存储不可用，离线功能已暂停'
  }
  signedIn = data.user
  installSnapshot(data)
  if (isMobile) window.moneylogAutoUpdate?.(apiBase)
  if (outbox.length) void syncAccount(true)
}
function installSnapshot(data, offline = false, preserve = false) {
  if (!data.user || data.user.id !== signedIn?.id || data.syncId !== syncId) return sessionEnded()
  ++revision
  lastStamp = data.stamp
  unavailable = offline
  const old = allBooks[currentBook],
    masks = new Map(allBooks.map((b) => [b.id, b.mask]))
  if (old) masks.set(old.id, mask)
  const id = data.selected ?? old?.id
  const scroll = main.scrollTop
  const next = data.books.findIndex((b) => b.id === id)
  const same =
    old &&
    old.id === id &&
    next >= 0 &&
    old.roles[old.active] === data.books[next].roles[data.books[next].active]
  currentBook = null
  allBooks = data.books
  profitSharing.prune()
  rpBudgets.clear()
  allBooks.forEach((b, i) => {
    b.mask = masks.get(b.id) ?? false
    for (const [k, n] of Object.entries(b.budgets)) rpBudgets.set(i + '|' + k, n)
  })
  if (!preserve || !same) closeSheet()
  if (!allBooks.length) {
    people = roles = merchants = projects = trash = logs = book = historyStack = []
    view = '首页'
    if (offline) return showOfflineView()
    $('header').innerHTML = $('nav').innerHTML = ''
    main.innerHTML = stPage(
      stHead('我的账本', true) +
        stDesc('当前没有可访问的账本，可联系管理员或加入其他账本。') +
        stList(
          stNav('joinBook', 'members', '使用邀请码加入') +
            stNav('create:账本', 'plus', '新建账本') +
            stNav('logout', 'back', '退出登录'),
        ),
    )
    paintStorageWarning()
    return
  }
  const prev = { month, filter, reportType, historyStack, calDate, trendDay }
  selectLedger(Math.max(0, next))
  if (same) {
    ;({ month, filter, reportType, historyStack, calDate, trendDay } = prev)
  } else {
    view = '首页'
    rpLastBook = -1
    rpPie = false
  }
  paint()
  main.scrollTop = same ? scroll : 0
}
async function bootRemote(timeout = 8000) {
  try {
    // A partial client cannot install a snapshot. Check before waiting for the network or IndexedDB.
    if (typeof month !== 'string' || typeof selectLedger !== 'function')
      throw new ReferenceError('Ledger state is unavailable')
    clearAccount()
    if (isMobile && !apiBase) {
      try {
        const saved = localStorage.getItem(serverKey)
        if (saved) setServerBase(saved)
      } catch {}
      if (!apiBase) return renderAuth('server')
    }
    renderAuth('loading')
    let data
    try {
      data = await remoteRequest('/api/state', undefined, timeout)
    } catch (err) {
      return renderAuth((await hasOfflineCopy()) ? 'offline' : 'error', err.message)
    }
    await acceptSession(data)
  } catch (err) {
    startupFailed(err)
  }
}

// Keep this independent of the renderer and retain local copies and pending writes.
function startupFailed(err) {
  console.error('MoneyLog initialization failed', err)
  signedIn = null
  bearer = ''
  ++revision
  for (const id of ['header', 'layer', 'nav', 'toast']) $(id).innerHTML = ''
  main.inert = false
  main.innerHTML = '<section class="au-startup" role="alert"><h1>账本界面加载失败</h1>' +
    '<p>请重新加载应用。若仍然失败，请关闭所有 MoneyLog 窗口后重新打开。</p>' +
    '<button type="button">重新加载应用</button></section>'
  main.querySelector('button').onclick = () => location.reload()
}
function sessionEnded() {
  clearAccount()
  renderAuth('login', '登录已过期，请重新登录原账号')
}
function showNetworkIssue() {
  if (!signedIn) return
  if (!unavailable) {
    unavailable = true
    // Drop long-term history, logs, budgets and trash when the live connection goes away.
    const selected = currentBook
    allBooks = recentBooks(allBooks)
    currentBook = null
    if (selected !== null) selectLedger(selected)
    rpReset()
    if (!form) closeSheet()
    view = '首页'
    filter = {}
    historyStack = []
    paint()
  }
}
function editingNow() {
  if (layer.querySelector('.ps-shared')) return false
  return layer.innerHTML || ['INPUT', 'SELECT', 'TEXTAREA'].includes(document.activeElement?.tagName)
}
function sameAccount(data) {
  if (data.syncId !== syncId || (data.user && data.user.id !== signedIn?.id))
    throw Object.assign(Error('登录状态已变化'), { status: 401 })
}
async function persistUpdate(data) {
  sameAccount(data)
  lastSynced = Date.now()
  await cacheSnapshot(data)
}
// Server snapshots are authoritative. The queue is displayed separately and
// never included in an incremental version map or an aggregate.
async function refreshData() {
  const versions = unavailable ? {} : Object.fromEntries(allBooks.map((b) => [b.id, b.version]))
  const data = await remoteRequest('/api/updates', { syncId, versions })
  sameAccount(data)
  const byId = new Map([...allBooks, ...data.books].map((b) => [b.id, b]))
  data.books = data.ids.map((id) => byId.get(id))
  return data
}
async function postPending(item) {
  const account = device
  try {
    const result = await transmit(item, account)
    sameAccount(result)
    await persistUpdate(result)
    await removePending(account, item.body.request)
    return result
  } catch (err) {
    if (device !== account || (!err.exhausted && ![400, 403, 409, 413, 422].includes(err.status))) throw err
    item.error = err.message
    await storePending(item, true)
    return null
  }
}
async function syncAccount(force = false, retry = false) {
  if (checking || publishing || writing || !signedIn || document.hidden) return
  if (force) closeSheet()
  const start = revision
  checking = true
  let draining = false
  try {
    const day = date(new Date())
    if (day !== today && !editingNow()) {
      if (month === ym(today)) month = ym(day)
      today = trendDay = calDate = day
      if (currentBook !== null) paint()
    }
    if (device && cacheDay !== day) {
      await cacheSnapshot({ books: allBooks, user: signedIn, syncId, stamp: lastStamp })
      if (start !== revision || writing) return
      if (unavailable && !editingNow()) paint()
    }
    if (!force && navigator.onLine === false) return showNetworkIssue()
    const status = await remoteRequest('/api/stamp')
    if (start !== revision || writing) return
    sameAccount(status)
    const changed = status.stamp !== lastStamp
    const removed = allBooks.some(
      (b) =>
        !status.stamp
          .split(':')[1]
          ?.split(',')
          .some((s) => s.startsWith(b.id + '-')),
    )
    // Even an explicit retry must leave a newly opened editor alone.
    // Losing access to a ledger still takes precedence over an edit.
    if (editingNow() && !removed) return
    const queue = await pendingRows().catch(() => {
      cacheWarning = '待同步记录读取失败，请检查本机存储'
      return outbox
    })
    if (start !== revision || writing || (editingNow() && !removed)) return
    const different = JSON.stringify(outbox) !== JSON.stringify(queue)
    outbox = queue
    const work = queue.filter((item) => !item.error || retry)
    if (!force && !unavailable && !changed && !different && !work.length) return
    let data = await refreshData()
    if (start !== revision || writing || (editingNow() && !removed)) return
    writing = draining = true
    await persistUpdate(data)
    for (const item of work) {
      const updated = await postPending(item)
      if (updated) data = updated
    }
    installSnapshot(data)
  } catch (err) {
    if (start !== revision) return
    if (err.status === 401) return sessionEnded()
    showNetworkIssue()
    if (unavailable && !editingNow()) paint()
    if (force) toast('暂时无法连接，请检查网络和服务器')
  } finally {
    if (draining) writing = false
    checking = false
  }
}
async function sendChange(op, notice = '已保存', target = currentBook) {
  if (writing || !signedIn) return
  writing = true
  ++revision
  const b = allBooks[target]
  const body = { id: b?.id, version: b?.version, actor: signedIn.id, syncId, op }
  const append = op.type === 'save' && !op.entry.id && !op.entry.refId
  try {
    if ((append || op.type === 'remove') && device && !cacheWarning && (!unavailable || device.wrapper))
      return await enqueueInstant(body)
    if (publishing) return toast('上一笔正在处理，请稍后重试')
    if (unavailable || navigator.onLine === false) return toast('此操作需要连接账本服务器')
    const fingerprint = JSON.stringify(body)
    if (unsent?.fingerprint !== fingerprint) unsent = { fingerprint, request: randomId() }
    const data = await remoteRequest('/api/change', { ...body, request: unsent.request })
    unsent = null
    await persistUpdate(data)
    installSnapshot(data)
    if (data.code) {
      stShow(
        '一次性邀请码',
        '<p class="st-note">' +
          esc(bookName) +
          ' · ' +
          esc(op.role) +
          ' · 24 小时内有效，仅限一人使用。</p>' +
          '<input class="invite-code" id="inviteCode" aria-label="邀请码" readonly value="' +
          esc(data.code) +
          '">' +
          '<p class="st-note">请通过私密渠道发给对方。新用户从登录页加入，已有账号从「我的账本」加入。关闭后无法再次查看。</p>' +
          btn('copyCode', '复制邀请码', 'st-primary wide'),
      )
    } else if (op.type === 'invite') toast('请重新生成邀请码，或撤销未使用的邀请')
    else toast(notice)
  } catch (err) {
    if (err.status === 401) return sessionEnded()
    if (err.status === 403 || err.status === 409) {
      const fresh = await remoteRequest('/api/state').catch(() => null)
      if (fresh && fresh.stamp !== lastStamp) {
        if (fresh.syncId !== syncId) return sessionEnded()
        await persistUpdate(fresh)
        installSnapshot(fresh)
        return toast('账本已有变更，本次未写入。请核对后重试')
      }
    }
    if (!err.status || err.status >= 500) {
      showNetworkIssue()
      toast('未确认保存结果，请检查网络并重试或刷新核对')
    } else toast(err.message)
  } finally {
    writing = false
  }
}
// Keep the synchronous action router, but wait for the server before painting
// a changed balance, budget, membership or lock.
function submitChange(op, notice) {
  void sendChange(op, notice)
  return true
}
async function signOut() {
  writing = true
  ++revision
  try {
    outbox = await pendingRows()
    if (outbox.length) {
      closeSheet()
      return syncInfo()
    }
    await forgetCopy(device)
    await remoteRequest('/api/logout', {})
    clearAccount()
    renderAuth('login')
  } catch (err) {
    if (device) {
      const records = await deviceTransaction('readonly', (c) => c.get(device.id)).catch(() => null)
      if (!records) {
        clearAccount()
        return renderAuth('login', '已清除本机副本，服务端退出未确认。联网后请重新登录并退出。')
      }
    }
    closeSheet()
    toast('退出未完成，请检查本机记录和网络后重试')
  } finally {
    writing = false
  }
}
function accountSettings() {
  return (
    stList(
      stHead('我的账号 · ' + esc(signedIn.username)) +
        stNav(
          'syncInfo',
          'swap',
          '本机副本',
          cacheWarning || (device?.wrapper ? '近 10 天' : '重新登录可启用离线解锁'),
        ) +
        stNav('joinBook', 'members', '使用邀请码加入账本') +
        stNav('logout', 'back', '退出登录'),
    ) + pwaInstallButton()
  )
}
function remoteAction(cmd) {
  if (writing || !signedIn) return
  const [k, v] = cmd.split(':'),
    index = Number(v)
  if (k === 'discardAsk')
    return ask(
      '放弃补传？',
      '仅删除这台设备上的待确认记录。若服务器已经收到该笔流水，账本中的记录仍会保留。',
      'discard:' + v,
    )
  if (k === 'discard') return discardPending(v)
  if (k === 'syncInfo') return syncInfo()
  if (k === 'sync') return syncAccount(true, true)
  if (k === 'close') return closeSheet()
  if (unavailable) {
    if (k === 'lockOffline') {
      clearAccount()
      return renderAuth('offline')
    }
    if (k === 'offlineBooks')
      return stShow(
        '切换账本',
        allBooks.map((b, i) => stNav('offlineSelect:' + i, 'book', esc(b.bookName))).join(''),
      )
    if (k === 'offlineSelect' && allBooks[index]) {
      selectLedger(index)
      closeSheet()
      return paint()
    }
    if (
      currentBook !== null &&
      ['new', 'kind', 'cat', 'key', 'save', 'trToggle', 'trCats', 'trEdit', 'trTemplate', 'trCopy'].includes(
        k,
      )
    )
      return dispatch(cmd)
    return toast('请联网后操作')
  }
  switch (k) {
    case 'logout':
      return outbox.length
        ? syncInfo()
        : ask('退出登录？', '将清除此账号的本机副本，下次打开需要重新登录。', 'logoutConfirm')
    case 'logoutConfirm':
      return signOut()
    case 'joinBook':
      return stShow(
        '加入账本',
        '<label class="st-form">邀请码<input id="joinCode" autocomplete="off" maxlength="100" placeholder="输入一次性邀请码"></label>' +
          btn('joinConfirm', '确认加入', 'st-primary wide'),
      )
    case 'joinConfirm':
      if (!$('joinCode').value.trim()) return toast('请输入邀请码')
      return sendChange({ type: 'join', code: $('joinCode').value.trim() }, '已加入账本')
    case 'copyCode': {
      const input = $('inviteCode')
      input.select()
      if (!navigator.clipboard) return toast('已选中，请长按复制')
      return navigator.clipboard.writeText(input.value).then(
        () => toast('邀请码已复制'),
        () => toast('已选中，请长按复制'),
      )
    }
    case 'newInvite':
      return sendChange({ type: 'invite', role: stRoles[+$('stRole').value] })
    case 'revokeAsk':
      return ask('撤销未使用的邀请？', '本账本中尚未使用的所有邀请码将立即失效。', 'revokeAll')
    case 'revokeAll':
      return sendChange({ type: 'cancelInvites' }, '已撤销未使用的邀请')
    case 'updateMember':
      return sendChange(
        {
          type: 'member',
          index,
          role: stRoles[+$('stRole').value],
          enabled: $('memberEnabled').value === '1',
        },
        '已更新成员权限',
      )
    case 'setRestore':
      return sendChange({ type: 'restore', id: trash[index]?.id }, '已恢复流水')
    case 'setMode':
      return sendChange({ type: 'mode', value: !!index })
    case 'remove':
      return sendChange({ type: 'remove', id: index }, '已移入回收站')
    case 'unseal':
      return sendChange({ type: 'unseal', index }, '已解封')
    case 'reset':
    case 'restore':
    case 'setUse':
    case 'setCreate':
    case 'setEditNow':
    case 'setSave':
    case 'trPhoto':
    case 'local':
    case 'localOn':
    case 'localOff':
      return
  }
  if (currentBook === null) {
    if (k === 'close') return closeSheet()
    if (v === '账本' && ['make', 'create'].includes(k)) homeAction(k, v, index)
    return
  }
  return dispatch(cmd)
}
if (onlineMode) {
  setInterval(() => syncAccount(), 4000)
  document.addEventListener('visibilitychange', () => {
    if (isMobile && !document.hidden && signedIn && !unavailable) window.moneylogAutoUpdate?.(apiBase)
    void syncAccount()
  })
  window.addEventListener('online', () => syncAccount())
  window.addEventListener('offline', () => {
    if (!writing && signedIn) showNetworkIssue()
  })
}
