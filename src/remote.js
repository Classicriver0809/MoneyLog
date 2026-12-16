// Shared mode retains the last server snapshot in memory. Only the HTTPS
// server address is remembered on a phone. The demo has its own storage.
const serverKey = 'moneylog.server.v1'
let apiBase = '',
  bearer = '',
  signedIn = null,
  lastStamp = '',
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

async function remoteRequest(path, body) {
  if (isMobile && !apiBase) throw Error('请先选择服务器')
  const headers = { 'X-MoneyLog': '1' }
  if (body) headers['Content-Type'] = 'application/json'
  if (isMobile && bearer) headers.Authorization = 'Bearer ' + bearer
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 15000)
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
    throw Error('无法连接账本服务，请检查网络或服务器地址')
  } finally {
    clearTimeout(timer)
  }
}
function clearAccount() {
  ++revision
  signedIn = null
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
function acceptSession(data) {
  clearAccount()
  if (!data.user) return renderAuth(data.setup ? 'setup' : 'login')
  bearer = data.token || ''
  signedIn = data.user
  installSnapshot(data)
}
function installSnapshot(data) {
  if (!data.user || data.user.id !== signedIn?.id) return acceptSession(data)
  ++revision
  lastStamp = data.stamp
  unavailable = false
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
  rpBudgets.clear()
  allBooks.forEach((b, i) => {
    b.mask = masks.get(b.id) ?? false
    for (const [k, n] of Object.entries(b.budgets)) rpBudgets.set(i + '|' + k, n)
  })
  closeSheet()
  if (!allBooks.length) {
    people = roles = merchants = projects = trash = logs = book = historyStack = []
    view = '首页'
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
async function bootRemote() {
  clearAccount()
  if (isMobile && !apiBase) {
    try {
      const saved = localStorage.getItem(serverKey)
      if (saved) setServerBase(saved)
    } catch {}
    if (!apiBase) return renderAuth('server')
  }
  renderAuth('loading')
  try {
    acceptSession(await remoteRequest('/api/state'))
  } catch (err) {
    renderAuth('error', err.message)
  }
}
function sessionEnded() {
  clearAccount()
  renderAuth('login', '登录状态已变化，请重新登录')
}
function showNetworkIssue() {
  if (!unavailable) toast('同步暂停，当前显示上次更新的数据')
  unavailable = true
  if ($('syncState')) $('syncState').textContent = '同步暂停'
}
function editingNow() {
  return layer.innerHTML || ['INPUT', 'SELECT', 'TEXTAREA'].includes(document.activeElement?.tagName)
}
async function syncAccount(force = false) {
  if (checking || writing || !signedIn || document.hidden) return
  checking = true
  const start = revision
  try {
    const stamp = force ? null : (await remoteRequest('/api/stamp')).stamp
    if (start !== revision || writing) return
    if (stamp === lastStamp && !unavailable) return
    const actorChanged = stamp && !stamp.startsWith(signedIn.id + ':')
    const removed =
      stamp &&
      currentBook !== null &&
      !stamp
        .slice(stamp.indexOf(':') + 1)
        .split(',')
        .some((item) => item.startsWith(allBooks[currentBook].id + '-'))
    if (!force && !actorChanged && !removed && editingNow()) return
    const data = await remoteRequest('/api/state')
    if (start !== revision || writing) return
    if (
      !force &&
      data.user?.id === signedIn.id &&
      data.books.some((b) => b.id === allBooks[currentBook]?.id) &&
      editingNow()
    )
      return
    installSnapshot(data)
    if (force) toast('已刷新账本')
  } catch (err) {
    if (start !== revision) return
    if (err.status === 401) sessionEnded()
    else showNetworkIssue()
  } finally {
    checking = false
  }
}
async function sendChange(op, notice = '已保存') {
  if (writing || !signedIn) return
  writing = true
  ++revision
  const b = allBooks[currentBook]
  const body = { id: b?.id, version: b?.version, actor: signedIn.id, op }
  const fingerprint = JSON.stringify(body)
  if (unsent?.fingerprint !== fingerprint)
    unsent = {
      fingerprint,
      request: Array.from(crypto.getRandomValues(new Uint8Array(16)), (n) =>
        n.toString(16).padStart(2, '0'),
      ).join(''),
    }
  try {
    const data = await remoteRequest('/api/change', { ...body, request: unsent.request })
    unsent = null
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
    await remoteRequest('/api/logout', {})
    clearAccount()
    renderAuth('login')
  } catch (err) {
    toast('退出未完成，请检查网络后重试')
  } finally {
    writing = false
  }
}
function accountSettings() {
  return stList(
    stHead('我的账号 · ' + esc(signedIn.username)) +
      stNav('sync', 'swap', '刷新账本', unavailable ? '同步暂停，点击重试' : '自动同步已开启') +
      stNav('joinBook', 'members', '使用邀请码加入账本') +
      stNav('logout', 'back', '退出登录'),
  )
}
function remoteAction(cmd) {
  if (writing || !signedIn) return
  const [k, v] = cmd.split(':'),
    index = Number(v)
  switch (k) {
    case 'logout':
      return ask('退出登录？', '下次打开需要重新登录。', 'logoutConfirm')
    case 'logoutConfirm':
      return signOut()
    case 'sync':
      return syncAccount(true)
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
  document.addEventListener('visibilitychange', () => syncAccount())
  window.addEventListener('online', () => syncAccount())
}
