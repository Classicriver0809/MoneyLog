// A closing is scoped to a single ledger, inclusive dates and optional dimensions.
const closings = () => (allBooks[currentBook].closings ??= [])
function frozen(x) {
  return (
    !!x &&
    closings().some(
      (lock) =>
        x.d >= lock.from &&
        x.d <= lock.to &&
        (lock.a == null || lock.a === x.a || (x.t === 2 && lock.a === x.b)) &&
        ['m', 'j', 'p'].every((k) => lock[k] == null || lock[k] === (x[k] ?? 0)),
    )
  )
}
function checkClosing(k, i, x) {
  if (['seal', 'sealSet', 'unseal', 'unsealAsk'].includes(k) && !stIsAdmin())
    return stDeny('请联系管理员操作封账')
  const affected =
    k === 'setRestore'
      ? [trash[i]]
      : k === 'save'
        ? [form, book.find((y) => y.id === form?.id)]
        : ['edit', 'remove', 'delete'].includes(k)
          ? [x]
          : []
  if (affected.some(frozen)) return stDeny('流水在封账范围内，请先由管理员解封')
  return true
}
function closeFields() {
  return { a: ['账户', accts], p: ['成员', people], m: ['商家', merchants], j: ['项目', projects] }
}
function closeList() {
  return stPage(
    stHead('封账记录', true) +
      stList(
        closings().length
          ? closings()
              .map((lock, i) => {
                const labels = Object.entries(closeFields())
                  .filter(([k]) => lock[k] != null)
                  .map(([k, [n, options]]) => n + ' · ' + esc(options[lock[k]]))
                  .join('，')
                return (
                  '<div class="st-row">' +
                  stName(
                    esc(lock.title),
                    lock.from + ' ～ ' + lock.to + '<br>' + (labels || '所有账户、成员、商家和项目'),
                  ) +
                  (stIsAdmin() ? btn('unsealAsk:' + i, '解封', 'st-pill') : '') +
                  '</div>'
                )
              })
              .join('')
          : empty('当前账本没有封账记录'),
      ) +
      stDesc('封账期间禁止新增、修改、删除或恢复范围内的流水。可继续查账和统计。') +
      (stIsAdmin() ? stFooter('seal', '新建封账') : ''),
  )
}
function closingAction(k, i) {
  switch (k) {
    case 'seal': {
      let fields = Object.entries(closeFields())
        .map(
          ([key, [label, list]]) =>
            '<label class="st-form">' +
            label +
            '<select id="scope' +
            key +
            '">' +
            options(list, -1, '全部') +
            '</select></label>',
        )
        .join('')
      stShow(
        '新建封账',
        '<label class="st-form">封账标题<input id="sealTitle" value="' +
          monthText(ym(today)) +
          '结算" maxlength="22"></label><label class="st-form">开始日期<input id="sealFrom" type="date" value="' +
          ym(today) +
          '-01"></label><label class="st-form">截止日期<input id="sealTo" type="date" value="' +
          today +
          '"></label>' +
          fields +
          btn('sealSet', '确认封账', 'st-primary wide'),
      )
      return true
    }
    case 'sealSet': {
      let from = $('sealFrom').value,
        to = $('sealTo').value,
        title = $('sealTitle').value.trim()
      if (
        !title ||
        !from ||
        !to ||
        from > to ||
        from.length !== 10 ||
        to.length !== 10 ||
        from < '1900-01-01' ||
        to > '2199-12-31'
      )
        return !stDeny('请填写标题并核对封账日期')
      const lock = { from, to, title }
      for (let key of Object.keys(closeFields())) {
        const value = $('scope' + key).value
        if (value !== '') lock[key] = Number(value)
      }
      if (onlineMode) return submitChange({ type: 'seal', lock }, '已封账')
      closings().push(lock)
      logOp('封账 · ' + title)
      closeSheet()
      paint()
      toast('已封账')
      return true
    }
    case 'unsealAsk':
      ask('解除封账？', '解除后可再次编辑该范围内的流水。', 'unseal:' + i)
      return true
    case 'unseal':
      logOp('解封 · ' + closings()[i].title)
      closings().splice(i, 1)
      closeSheet()
      paint()
      return true
    case 'rename':
      stShow(
        '修改账本名称',
        '<label class="st-form">账本名称<input id="ledgerName" maxlength="14" value="' +
          esc(bookName) +
          '"></label>' +
          btn('renameSave', '保存', 'st-primary wide'),
      )
      return true
    case 'renameSave': {
      const name = $('ledgerName').value.trim()
      if (
        !/^[A-Za-z0-9\u4e00-\u9fff·（）() _-]{1,14}$/.test(name) ||
        allBooks.some((b, j) => j !== currentBook && b.bookName === name)
      )
        return !stDeny('请输入不重复的有效账本名称')
      if (onlineMode) return submitChange({ type: 'rename', name })
      logOp('账本名称更改为 ' + name)
      bookName = name
      saveLedger()
      closeSheet()
      paint()
      return true
    }
    default:
      return false
  }
}
