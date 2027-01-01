function dispatch(cmd) {
  let [k, v] = cmd.split(':'),
    i = Number(v),
    x = book.find((y) => y.id === i)
  if (!canAct(k, v, i, x) || !checkClosing(k, i, x) || closingAction(k, i)) return
  if (k.startsWith('rp-')) return rpAction(k, v)
  if (k.startsWith('ps-')) return profitSharing.action(k, v)
  if (homeAction(k, v, i) || settingsAction(k, v, i, x) || transactionAction(k, v, i, x)) return
  switch (k) {
    case 'close':
      closeSheet()
      return
    case 'home':
      historyStack = []
      screen('首页', false)
      return
    case 'back': {
      const prev = historyStack.pop()
      if (!prev) return action('home')
      filter = prev.filter
      month = prev.month
      screen(prev.view, false, false)
      main.scrollTop = prev.scroll
      return
    }
    case 'go':
      if (v === '利润分成') profitSharing.start()
      screen(v)
      return
    case 'tab':
      historyStack = [{ view: '首页', month: ym(today), filter: {}, scroll: 0 }]
      month = ym(today)
      screen(v, false)
      return
    case 'mask':
      mask = !mask
      break
    case 'month': {
      const d = new Date(month + '-01T12:00:00')
      d.setMonth(d.getMonth() + i)
      if (d.getFullYear() < 1900 || d.getFullYear() > 2199) return
      month = ym(date(d))
      delete filter.d
      break
    }
    case 'thismonth':
      month = ym(today)
      delete filter.d
      break
    case 'date':
      flow({ d: v }, ym(v))
      return
    case 'acct':
      flow({ a: i })
      return
    case 'category':
      flow({ c: v, t: 0 })
      return
    case 'detail':
      detail(x)
      return
    case 'kind':
      if (form.t !== i) {
        form.t = i
        form.c = cats[i][0]
        if (form.a === form.b) form.b = form.a === 0 ? 1 : 0
        editor()
      }
      return
    case 'cat':
      form.c = cats[form.t][i]
      editor()
      return
    case 'key':
      keypad(v)
      return
    case 'save':
      commit()
      return
    case 'delete':
      ask('删除这笔流水？', x.c + ' · ' + money(x.n) + ' 元，将同步更新余额和统计。', 'remove:' + i)
      return
    case 'reset':
      ask('还原全部演示数据？', '所有账本、本机试记和预算都将还原。请提前导出需要保留的流水。', 'restore')
      return
    case 'restore':
      rpReset()
      seed()
      action('home')
      toast('已还原')
      return
    default:
      return
  }
  paint()
}
document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-go]')
  if (b?.dataset.go === 'close' || e.target === layer) return navigateBack()
  if (b) action(b.dataset.go)
})
document.addEventListener('input', (e) => {
  const t = e.target,
    f = t.dataset.field
  if (f && form) form[f] = ['a', 'b', 'p', 'm', 'j'].includes(f) ? Number(t.value) : t.value
  if (t.id === 'search') {
    filter.q = t.value
    $('results').innerHTML = grouped()
  }
})
document.addEventListener('change', (e) => {
  let t = e.target
  if (['person', 'account'].includes(t.id)) {
    filter[t.id === 'account' ? 'a' : 'p'] = t.value === '' ? null : Number(t.value)
    $('results').innerHTML = grouped()
  }
})
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && !document.querySelector('dialog[open]')) return navigateBack()
  if (onlineMode && (writing || !signedIn)) return
  if (
    !form ||
    e.target.closest('input,select') ||
    layer.querySelector('.trsubpanel') ||
    e.metaKey ||
    e.ctrlKey
  )
    return
  if (/^[0-9.]$/.test(e.key)) keypad(e.key)
  if (e.key === 'Backspace') keypad('退格')
  if (e.key === 'Enter') {
    e.preventDefault()
    action('save')
  }
})
