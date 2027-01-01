// Keep the last confirmed revision separate from the pending view. Never cache a
// projection, advertise its predicted version or send a temporary ledger ID.
let confirmedBooks = [], publishing = false, localWrite = Promise.resolve()
function serializeLocal(task) {
  const work = localWrite.then(task)
  localWrite = work.catch(() => {})
  return work
}

function operationName({ type, entry, kind }) {
  if (type === 'save') return entry.id ? '修改流水' : entry.refId ? '退款' : '新增流水'
  return ({
    remove: '删除流水', restore: '恢复流水', seal: '封账', unseal: '解封', mode: '切换记账模式',
    create: '创建账本', rename: '账本改名', budget: '设置预算', tag: kind === 'm' ? '新增商家' : '新增项目',
    shareProfit: '分享分成', unshareProfit: '撤回分成', member: '调整成员权限',
    cancelInvites: '撤销邀请', invite: '生成邀请', join: '加入账本',
  })[type] || '修改账本'
}

function provisionalLedger(item) {
  return {
    ...LedgerCore.createLedger(item.body.op.name),
    id: item.temp, version: 1, active: 0,
    people: [signedIn.name], roles: ['管理员'], enabled: [true],
  }
}

// LedgerCore replaces rows instead of mutating them. Only the arrays and the
// budget map need copying, even for books containing years of transactions.
function projectChange(ledger, item) {
  const { op } = item.body
  const b = { ...ledger, budgets: { ...ledger.budgets }, version: ledger.version + 1 }
  for (const key of ['book', 'trash', 'logs', 'merchants', 'projects', 'roles', 'enabled', 'closings'])
    b[key] = ledger[key].slice()
  if (op.type === 'member') {
    if (b.roles[b.active] !== '管理员' || op.index <= 0 || op.index === b.active || !b.people[op.index])
      throw Error('不能修改该成员权限')
    b.roles[op.index] = op.role
    b.enabled[op.index] = op.enabled
  } else if (!['invite', 'cancelInvites'].includes(op.type)) {
    LedgerCore.applyOperation(b, b.active, op)
    if (op.type === 'save' && !op.entry.id) b.book[b.book.length - 1].id = item.temp
    if (b.roles[b.active] !== '管理员') b.trash = []
  }
  return b
}

function projectedBooks(books) {
  const result = books.slice()
  for (const item of outbox) {
    if (!item.instant || item.error) continue
    const { id, op } = item.body
    if (op.type === 'create') result.push(provisionalLedger(item))
    else if (op.type !== 'join') {
      const i = result.findIndex((b) => b.id === id)
      if (i < 0) continue
      // A fresh snapshot can already contain a write after a lost response.
      // The idempotent replay below will reconcile the final server state.
      try { result[i] = projectChange(result[i], item) } catch {}
    }
  }
  return result
}

function repaintPending(selected) {
  installSnapshot({ user: signedIn, syncId, books: confirmedBooks, stamp: lastStamp, selected }, unavailable, true)
}

function failureDialog(item, reason) {
  const entry = item.previous || item.body.op.entry
  const label = operationName(item.body.op)
  const dialog = document.createElement('dialog')
  dialog.className = 'ml-failure'
  dialog.setAttribute('aria-label', entry ? '流水提交失败' : '账本提交失败')
  dialog.innerHTML = '<h2></h2><p></p><p></p><button type="button" class="act wide">知道了</button>'
  dialog.querySelector('h2').textContent = item.previous ? '删除未确认，已恢复流水' :
    label === '新增流水' ? '这笔流水暂未入账' : label + '未确认'
  const [title, note] = dialog.querySelectorAll('p')
  title.textContent = item.name + (entry ? ' · ' + entry.c + ' ' + money(entry.n) + ' 元' : '')
  note.textContent = reason
  dialog.querySelector('button').onclick = () => dialog.close()
  dialog.onclose = () => dialog.remove()
  document.body.append(dialog)
  dialog.showModal()
}

// The same operation ID survives timeouts, retries and app restarts.
async function transmit(item, account) {
  const body = item.body
  for (const delay of [0, 500, 1200, 2500]) {
    if (delay) await new Promise((resolve) => setTimeout(resolve, delay))
    if (device !== account || navigator.onLine === false) throw Error('连接已断开')
    try {
      return await remoteRequest('/api/change', body)
    } catch (err) {
      if (err.status && err.status < 500 && ![408, 429].includes(err.status)) throw err
      if (device !== account || navigator.onLine === false) throw err
    }
  }
  const { id, request, syncId } = body
  const result = await remoteRequest('/api/receipt', { id, request, syncId }).catch((err) => {
    if (err.status === 401) throw err
    return null
  })
  if (result?.committed && !['join', 'create'].includes(body.op.type)) return result
  throw Object.assign(Error(result
    ? '已重试 3 次，服务器尚未记录这次操作。可在「设置 → 本机副本」重新提交。'
    : '已重试 3 次，仍无法确认结果。请先联网核对，在「设置 → 本机副本」重试，避免重复记账。'),
  { exhausted: true })
}

async function enqueueInstant(body, notice) {
  const account = device
  const { op, id } = body
  const ledger = allBooks.find((b) => b.id === id)
  const previous = op.type === 'remove' ? ledger?.book.find((x) => x.id === op.id) : undefined
  if (op.type === 'remove' && (!previous || previous.id < 0)) return toast('请稍后再操作')
  const instant = !unavailable && navigator.onLine !== false
  const request = randomId()
  const item = {
    body: { ...body, request },
    at: Math.max(Date.now(), (outbox.at(-1)?.at || 0) + 1),
    name: op.type === 'create' ? op.name : ledger?.bookName || '我的账本',
    instant, previous, temp: -1 - parseInt(request.slice(0, 12), 16),
  }
  if (op.type === 'save' && !op.entry.id && !op.entry.refId) {
    // Appends can cross versions, except when they rely on new tag indices.
    const base = confirmedBooks.find((b) => b.id === id)
    if ((!op.entry.m || base?.merchants[op.entry.m]) && (!op.entry.j || base?.projects[op.entry.j])) {
      item.body.append = true
      item.body.version = base?.version || 1
    }
  }
  // Strict mutations rely on the projected revision of their predecessor.
  // A concurrent writer may have consumed that revision after a rejection.
  if (!item.body.append && !['create', 'join'].includes(op.type)) {
    const prior = outbox.filter((x) => x.instant && !x.error && x.body.id === id &&
      !['join', 'create'].includes(x.body.op.type)).at(-1)
    if (prior) item.after = prior.body.request
  }
  if (instant) {
    try {
      if (op.type === 'create') provisionalLedger(item)
      else if (op.type !== 'join') projectChange(ledger, item)
    } catch (err) {
      return toast(err.message)
    }
  }
  try {
    await storePending(item)
  } catch {
    return toast('本机保存失败，尚未提交。请检查存储空间并重试')
  }
  if (account !== device) return
  outbox.push(item)
  closeSheet()
  if (!instant) showNetworkIssue()
  repaintPending(op.type === 'create' ? item.temp : undefined)
  if (!instant || unavailable) return toast('已保存在本机')
  if (!['save', 'remove', 'join', 'invite'].includes(op.type)) toast(notice)
  void publishInstant()
}

function invitationReady(item, data) {
  if (!data.code) return toast('请重新生成邀请码，或撤销未使用的邀请')
  if (!editingNow()) {
    return stShow(
      '一次性邀请码',
      '<p class="st-note">' + esc(item.name) + ' · ' + esc(item.body.op.role) +
        ' · 24 小时内有效，仅限一人使用。</p>' +
        '<input class="invite-code" id="inviteCode" aria-label="邀请码" readonly value="' +
        esc(data.code) + '">' +
        '<p class="st-note">请通过私密渠道发给对方。关闭后无法再次查看。</p>' +
        btn('copyCode', '复制邀请码', 'st-primary wide'),
    )
  }
  const dialog = document.createElement('dialog')
  dialog.className = 'ml-failure'
  dialog.setAttribute('aria-label', '一次性邀请码')
  dialog.innerHTML = '<h2>一次性邀请码</h2><p></p>' +
    '<input class="invite-code" id="inviteCode" aria-label="邀请码" readonly>' +
    '<p>请通过私密渠道发给对方。关闭后无法再次查看。</p>' +
    '<button type="button" class="act wide">复制邀请码</button>' +
    '<button type="button" class="wide">关闭</button>'
  dialog.querySelector('p').textContent = item.name + ' · ' + item.body.op.role + ' · 24 小时内有效，仅限一人使用。'
  dialog.querySelector('input').value = data.code
  dialog.querySelector('button').onclick = () => remoteAction('copyCode')
  dialog.querySelector('button:last-child').onclick = () => dialog.close()
  dialog.onclose = () => dialog.remove()
  document.body.append(dialog)
  dialog.showModal()
}

async function settlePending(item, account, data) {
  if (device !== account || !outbox.includes(item)) return
  if (!data) {
    await storePending(item, true)
    if (device !== account) return
    repaintPending()
    if (item.instant) failureDialog(item, item.error)
    return
  }
  const { op, request } = item.body
  const old = allBooks[currentBook]
  if (op.type === 'create') {
    if (!Number.isSafeInteger(data.selected) || data.selected < 1) throw Error('账本编号未确认')
    await resolveLedger(account, item, data.selected)
    if (device !== account) return
    if (old?.id === item.temp) old.id = data.selected
    profitSharing.replaceId(item.temp, data.selected)
  } else await removePending(account, request)
  if (device !== account) return
  if (op.type !== 'join' || editingNow() || old?.id !== item.body.id) delete data.selected
  installSnapshot(data, false, true)
  if (op.type === 'invite') invitationReady(item, data)
  if (op.type === 'join') toast('已加入账本')
}

async function publishInstant(includeOffline = false, retry = false) {
  if (publishing || unavailable || !device) return
  const account = device
  const retries = new Set(retry ? outbox.filter((x) => x.error) : [])
  publishing = true
  try {
    while (device === account && !unavailable) {
      const item = outbox.find((x) => retries.has(x) || (!x.error && (includeOffline || x.instant)))
      if (!item) break
      retries.delete(item)
      const { body } = item
      let result
      if (body.id < 0 && !['join', 'create'].includes(body.op.type)) {
        item.error = '请先完成所属账本的创建'
      } else if (item.after && outbox.some((x) => x.body.request === item.after && x.error)) {
        item.error = '此前的关联操作尚未成功，请先核对账本'
      } else {
        result = await postPending(item)
      }
      if (device !== account) return
      await serializeLocal(() => settlePending(item, account, result))
    }
  } catch (err) {
    if (device !== account) return
    if (err.status === 401) return sessionEnded()
    showNetworkIssue()
  } finally {
    publishing = false
  }
}
