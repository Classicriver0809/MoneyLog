// allBooks is always a server snapshot. Only the current view gets a local overlay.
let publishing = false, temporaryId = 0
function projectPending() {
  const ledger = allBooks[currentBook]
  if (!ledger) return
  book = ledger.book.slice()
  if (unavailable) return
  for (const { body, instant, error, temp } of outbox) {
    if (!instant || error || body.id !== ledger.id) continue
    if (body.op.type === 'remove') book = book.filter((x) => x.id !== body.op.id)
    else book.push({ ...body.op.entry, id: temp, p: ledger.active })
  }
}

function repaintPending() {
  projectPending()
  if (currentBook === null) return
  const scroll = main.scrollTop
  paint()
  main.scrollTop = scroll
}

function failureDialog(item, reason) {
  const entry = item.previous || item.body.op.entry
  const dialog = document.createElement('dialog')
  dialog.className = 'ml-failure'
  dialog.setAttribute('aria-label', '流水提交失败')
  dialog.innerHTML = '<h2></h2><p></p><p></p><button type="button" class="act wide">知道了</button>'
  dialog.querySelector('h2').textContent = item.previous ? '删除未确认，已恢复流水' : '这笔流水暂未入账'
  const [title, note] = dialog.querySelectorAll('p')
  title.textContent = item.name + ' · ' + entry.c + ' ' + money(entry.n) + ' 元'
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
  if (result?.committed) return result
  throw Object.assign(Error(result
    ? '已重试 3 次，服务器尚未记录这次操作。可在「设置 → 本机副本」重新提交。'
    : '已重试 3 次，仍无法确认结果。请先联网核对，在「设置 → 本机副本」重试，避免重复记账。'),
  { exhausted: true })
}

async function enqueueInstant(body) {
  const account = device
  const previous = body.op.type === 'remove' ? book.find((x) => x.id === body.op.id) : undefined
  if (body.op.type === 'remove' && (!previous || previous.id < 0)) return toast('请稍后再操作')
  const instant = !unavailable && navigator.onLine !== false
  const item = {
    body: { ...body, request: randomId(), append: !previous },
    at: Date.now(), name: bookName, instant, previous, temp: --temporaryId,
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
  repaintPending()
  if (!instant || unavailable) return toast('已保存在本机')
  void publishInstant()
}

// Serialise requests without locking the editor for the duration of the network call.
async function publishInstant() {
  if (publishing) return
  const account = device
  publishing = true
  try {
    while (device === account && !unavailable) {
      const item = outbox.find((x) => x.instant && !x.error)
      if (!item) break
      const { body, previous } = item
      const ledger = allBooks.find((b) => b.id === body.id)
      // An earlier queued write may have advanced the ledger. Never delete an edited row.
      if (previous && ledger && body.version !== ledger.version &&
          JSON.stringify(ledger.book.find((x) => x.id === previous.id)) === JSON.stringify(previous)) {
        body.version = ledger.version
        await storePending(item, true)
      }
      const result = await postPending(item)
      if (device !== account) return
      if (result) installSnapshot(result, false, true)
      else {
        repaintPending()
        failureDialog(item, item.error)
      }
    }
  } catch (err) {
    if (device !== account) return
    if (err.status === 401) return sessionEnded()
    showNetworkIssue()
  } finally {
    publishing = false
  }
}
