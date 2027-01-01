// All currency amounts remain in integer fen until formatted or exported.
const rpColors = [
  '#e287a1',
  '#57c5be',
  '#f6b567',
  '#859adf',
  '#ac87dd',
  '#b3ca6a',
  '#71add5',
  '#eb8f68',
  '#96c6a4',
  '#db99d2',
]
const rpPeriods = ['本月', '上月', '本年', '去年', '自定义', '全部时间']
const rpBudgets = new Map()
let rpBType = 0,
  rpPie = false,
  rpLastBook = -1,
  rpEx = {}
function rpReset() {
  profitSharing.reset()
  rpBudgets.clear()
  rpLastBook = -1
  rpBType = 0
  rpPie = false
}
function rpCheckBook() {
  if (rpLastBook !== currentBook) {
    rpLastBook = currentBook
    rpEx = { period: 2, from: ym(today) + '-01', to: today, mode: 0 }
    rpBType = 0
  }
}
function rpMonth() {
  return (
    '<div class="rp-month">' +
    btn('month:-1', icon('back', 16), '', '上个月') +
    btn('thismonth', icon('calendar', 15) + monthText(month), '', '返回本月') +
    btn('month:1', icon('right', 16), '', '下个月') +
    '</div>'
  )
}
function rpGroup(rows, t, key = parentCat) {
  const groups = new Map()
  for (const x of rows) {
    if (x.t !== t) continue
    const c = key(x.c) || x.c
    if (!groups.has(c)) groups.set(c, { c, n: 0, count: 0, rows: [] })
    let g = groups.get(c)
    g.n += x.n
    g.count++
    g.rows.push(x)
  }
  return [...groups.values()].sort((a, b) => b.n - a.n)
}
function rpRanks(t, rows, isBudget = false) {
  const groups = rpGroup(rows, t),
    total = sum(rows, t)
  if (!groups.length) return empty('本月还没有' + types[t] + '流水')
  const positive = groups.every((g) => g.n >= 0) && total > 0
  const divisor = positive ? total : Math.max(1, ...groups.map((g) => Math.abs(g.n)))
  const pie = rpPie && !isBudget && positive
  let chart = ''
  if (pie) {
    let n = 0
    const stops = groups.map((g, i) => {
      let start = (n / divisor) * 100
      n += g.n
      return rpColors[i % rpColors.length] + ' ' + start + '% ' + (n / divisor) * 100 + '%'
    })
    chart =
      '<div class="rp-pie" style="background:conic-gradient(' +
      stops.join(',') +
      ')" role="img" aria-label="分类占比饼图"></div>'
  }
  const bars = groups
    .map(({ c, n, count }, i) => {
      let color = rpColors[i % rpColors.length],
        pct = (n / divisor) * 100
      let symbol = pie
        ? '<i style="background:' + color + '"></i>'
        : '<span class="rp-symbol" style="--rk:' +
          color +
          '">' +
          icon(['bag', 'wallet', 'house', 'car', 'gift', 'list'][i % 6], 17) +
          '</span>'
      let label = positive ? (Math.round(pct * 100) / 100).toFixed(2) + '%' : count + ' 笔'
      const bar = pie
        ? ''
        : '<div class="rp-bar"><span style="width:' +
          Math.abs(pct) +
          '%;background:' +
          color +
          '"></span></div>'
      return btn(
        'rp-drill:' + t + '-' + i,
        symbol +
          '<div class="grow"><div class="rp-line"><span>' +
          esc(c) +
          '</span><small>' +
          label +
          '</small><b>' +
          money(n) +
          '</b></div>' +
          bar +
          '</div>' +
          icon('right', 13),
        'rp-rank',
      )
    })
    .join('')
  return chart + bars + (!positive ? '<p class="rp-note">含退款或净额为零，条形图按金额绝对值显示。</p>' : '')
}
document.addEventListener('click', (e) => {
  if (!e.target.classList.contains('rp-pie')) return
  const r = e.target.getBoundingClientRect(),
    dx = e.clientX - r.left - r.width / 2,
    dy = e.clientY - r.top - r.height / 2
  const t = reportType,
    a = monthly(),
    total = sum(a, t),
    target = ((Math.atan2(dx, -dy) / Math.PI / 2 + 1) % 1) * total
  let running = 0
  const i = rpGroup(a, t).findIndex((g) => (running += g.n) > target)
  if (i >= 0) rpDrill(t, i)
})
function report() {
  rpCheckBook()
  const t = reportType,
    rows = monthly(),
    total = sum(rows, t)
  return (
    '<div class="rp">' +
    tabs(['分类支出', '分类收入'], t, 'rp-type') +
    rpMonth() +
    btn('go:利润分成', badge('members', 2, 18) +
      '<b>利润分成</b><span class="grow end">' +
      (allBooks[currentBook].profitShares?.some((s) => s.period === month) ? '有共享结算单' : '按成员汇总') +
      '</span>' + icon('right', 15), 'ps-entry') +
    '<section class="rp-card"><div class="between"><div><small>总' +
    types[t] +
    '（元）</small><div class="rp-number rp-color' +
    t +
    '">' +
    money(total) +
    '</div></div>' +
    '<div class="rp-switch">' +
    btn('rp-chart:1', '饼图', rpPie ? 'on' : '') +
    btn('rp-chart:0', '条形图', !rpPie ? 'on' : '') +
    '</div></div></section>' +
    '<section class="rp-card">' +
    rpRanks(t, rows) +
    '</section>' +
    '<div class="rp-foot"><small>转账不计收支，退款冲减支出</small>' +
    btn('rp-reportout', icon('export', 15) + '导出报表', 'rp-link') +
    '</div></div>'
  )
}
function rpDrill(t, i) {
  const group = rpGroup(monthly(), t)[i]
  if (!group) return
  const children = rpGroup(group.rows, t, (c) => c)
  if (children.length === 1) return flow({ t, c: children[0].c })
  show(
    sheetTitle(esc(group.c)) +
      '<div class="rp"><p class="rp-note">' +
      monthText(month) +
      ' · ' +
      group.count +
      ' 笔 · ' +
      money(group.n) +
      ' 元</p>' +
      btn('rp-parent:' + t + '-' + i, '全部明细' + icon('right', 13), 'rp-choice') +
      children
        .map((v, j) =>
          btn(
            'rp-item:' + t + '-' + i + '-' + j,
            '<span>' +
              esc(v.c) +
              '</span><small>' +
              v.count +
              ' 笔</small><b>' +
              money(v.n) +
              '</b>' +
              icon('right', 14),
            'rp-line rp-child',
          ),
        )
        .join('') +
      '</div>',
  )
}
function rpBudgetKey() {
  return currentBook + '|' + month + '|' + rpBType
}
function rpGoal() {
  return rpBudgets.get(rpBudgetKey()) ?? (!rpBType && month === ym(today) ? Number(budget) || 0 : 0)
}
function budgetPage() {
  rpCheckBook()
  let t = rpBType,
    rows = monthly(),
    used = sum(rows, t),
    target = rpGoal(),
    left = target - used,
    ratio = target ? Math.max(0, (used / target) * 100) : 0
  let goal = t ? '收入目标' : '总预算',
    state = !target
      ? '未设置'
      : t
        ? left > 0
          ? '距离目标'
          : '超出目标'
        : left >= 0
          ? '总预算剩余'
          : '超出预算'
  return (
    '<div class="rp rp-budget">' +
    tabs(['支出预算', '收入目标'], t, 'rp-target') +
    rpMonth() +
    '<section class="rp-card"><div class="between"><div><small>' +
    state +
    '</small><div class="rp-number ' +
    (target && left < 0 && !t ? 'rp-color1' : '') +
    '">' +
    (target ? money(Math.abs(left)) : '—') +
    '</div></div>' +
    btn('rp-edit', '设置' + goal + icon('pencil', 13), 'rp-set') +
    '</div>' +
    '<div class="rp-meter"><div style="width:' +
    Math.min(100, ratio) +
    '%;background:' +
    (t || ratio > 100 ? '#ed8b74' : '#63c3b8') +
    '"></div></div><div class="between"><small>已' +
    types[t] +
    ' ' +
    money(used) +
    '</small><small>' +
    goal +
    ' ' +
    money(target) +
    '</small></div></section>' +
    '<section class="rp-card"><div class="rp-foot">分类' +
    types[t] +
    btn('rp-all:' + t, '查看流水' + icon('right', 13), 'rp-link') +
    '</div>' +
    rpRanks(t, rows, true) +
    '</section></div>'
  )
}
function rpBounds(f) {
  const y = Number(today.slice(0, 4)),
    start = ym(today) + '-01',
    prev = shift(start, -1),
    m = Number(today.slice(5, 7))
  return [
    [start, date(new Date(y, m, 0))],
    [ym(prev) + '-01', prev],
    [y + '-01-01', y + '-12-31'],
    [y - 1 + '-01-01', y - 1 + '-12-31'],
    [f.from, f.to],
    ['1900-01-01', '2199-12-31'],
  ][f.period]
}
function rpMatch(f) {
  const [start, end] = rpBounds(f)
  return ordered().filter((x) => {
    if (x.d < start || x.d > end || (f.mode && x.t === 2)) return false
    if (f.a != null && f.a !== x.a && !(x.t === 2 && f.a === x.b)) return false
    if (['p', 'm', 'j'].some((k) => f[k] != null && f[k] !== (x[k] ?? 0))) return false
    if (f.out != null || f.in != null)
      return (
        (x.t === 0 && f.out != null && x.c === cats[0][f.out]) ||
        (x.t === 1 && f.in != null && x.c === cats[1][f.in])
      )
    return true
  })
}
function rpFilterRow(k, label, ic, list, active, helper = '') {
  const labelRight = (active == null ? '全部' : list[active]) || '全部'
  return btn(
    'rp-choose:' + k,
    icon(ic, 17) +
      '<span>' +
      label +
      '</span><div class="grow end"><span>' +
      esc(labelRight) +
      '</span>' +
      helper +
      '</div>' +
      icon('right', 13),
    'rp-filter',
  )
}
function rpFilterLists() {
  return {
    period: ['选择周期', rpPeriods],
    out: ['支出分类', cats[0]],
    in: ['收入分类', cats[1]],
    a: ['账户', accts],
    p: ['成员', people],
    m: ['商家', merchants],
    j: ['项目', projects],
  }
}
function exportsPage() {
  rpCheckBook()
  const f = rpEx,
    [start, end] = rpBounds(f),
    count = rpMatch(f).length
  const range =
    f.period === 5
      ? ''
      : '<small>' + start.replaceAll('-', '.') + ' – ' + end.replaceAll('-', '.') + '</small>'
  const fields = rpFilterLists()
  return (
    '<div class="rp rp-export">' +
    tabs(['流水导出', '报表导出'], f.mode, 'rp-mode') +
    '<div class="rp-foot"><small>选择导出范围</small>' +
    btn('rp-clear', '重置', 'rp-link') +
    '</div>' +
    '<section class="rp-card">' +
    rpFilterRow('period', '周期', 'calendar', rpPeriods, f.period, range) +
    ['out', 'in', 'a', 'p', 'm', 'j']
      .map((k, i) =>
        rpFilterRow(
          k,
          fields[k][0],
          ['budget', 'cash', 'wallet', 'members', 'bag', 'book'][i],
          fields[k][1],
          f[k],
        ),
      )
      .join('') +
    '</section><p class="rp-note">' +
    (f.mode ? '按月份和收支分类汇总，转账不计入报表。' : '包含商家、项目和备注，不含图片。') +
    (f.out != null || f.in != null ? '仅包含选中的收支分类。' : '') +
    '<br>本地生成 CSV 文件，可用 Excel 打开。</p>' +
    btn('rp-save', '导出' + (f.mode ? '报表' : '流水') + ' · ' + count + ' 笔', 'rp-submit') +
    '</div>'
  )
}
function rpPick(k) {
  let [title, options] = rpFilterLists()[k]
  let choices = options.map((name, i) => [name, i])
  if (k !== 'period') choices.unshift(['全部', -1])
  show(
    sheetTitle(title) +
      '<div class="rp rp-choices">' +
      choices
        .map(([name, i]) =>
          btn(
            'rp-pick:' + k + '-' + (i < 0 ? 'all' : i),
            esc(name) + ((rpEx[k] ?? -1) === i ? icon('tick', 17) : ''),
            'rp-choice',
          ),
        )
        .join('') +
      '</div>',
  )
}
function rpRows(f) {
  const list = rpMatch(f)
  if (!f.mode) {
    return [
      [
        '日期',
        '类型',
        '一级分类',
        '二级分类',
        '金额（元）',
        '账户',
        '转入账户',
        '成员',
        '商家',
        '项目',
        '备注',
      ],
      ...list.map((x) => [
        x.d,
        x.refId != null ? '退款' : types[x.t],
        x.t === 2 ? '转账' : parentCat(x.c),
        x.c,
        x.n,
        accts[x.a],
        x.t === 2 ? accts[x.b] : '',
        people[x.p],
        merchants[x.m ?? 0],
        projects[x.j ?? 0],
        x.note,
      ]),
    ]
  }
  const data = [['月份', '类型', '一级分类', '二级分类', '合计（元）', '笔数']]
  for (const m of new Set(list.map((x) => ym(x.d)))) {
    const rows = list.filter((x) => ym(x.d) === m)
    for (let t of [0, 1])
      for (let g of rpGroup(rows, t, (c) => c)) data.push([m, types[t], parentCat(g.c), g.c, g.n, g.count])
  }
  return data
}
function rpEncode(rows, amountColumns = [4]) {
  return (
    '\ufeff' +
    rows
      .map((r) =>
        r
          .map((v, i) => {
            if (typeof v === 'number') {
              if (!amountColumns.includes(i)) return String(v)
              const digits = String(Math.abs(v)).padStart(3, '0')
              return (v < 0 ? '-' : '') + digits.slice(0, -2) + '.' + digits.slice(-2)
            }
            let s = String(v ?? '')
            if (/^\s*[=+@\-]/.test(s)) s = "'" + s
            return '"' + s.replaceAll('"', '""') + '"'
          })
          .join(','),
      )
      .join('\r\n')
  )
}
function rpDownload() {
  const rows = rpRows(rpEx)
  if (rows.length === 1) return toast('所选范围没有可导出的流水')
  const [start, end] = rpBounds(rpEx)
  const period = rpEx.period === 5 ? '全部时间' : start + '至' + end
  return rpSaveCSV([bookName, rpEx.mode ? '报表' : '流水', period], rows)
}
function rpProfitDownload(ledger, period, mode, rounding, result) {
  if (!['管理员', '财务'].includes(ledger?.roles?.[ledger.active]) || ledger.enabled?.[ledger.active] === false)
    return toast('仅所选账本的管理员和财务可以导出')
  if (!(result?.ratioTotal > 0)) return toast('请至少填写一份有效的分成比例')
  const r = result
  const source = mode === 'manual' ? '手动录入' : '账本月度收支'
  const rows = [
    ['账本', ledger.bookName, '月份', period, '来源', source, '尾差', rounding === 'last' ? '末人补差' : '最大余数法'],
    ['汇总（元）', '收入合计', '支出合计', '净利润', '可分配利润', '资金缺口'],
    ['全部', r.totalIncome, r.totalExpense, r.balance, r.profit, r.deficit],
    [],
    ['项目（元）', '收入', '支出', '项目净额'],
    ...r.projectRows.map((p) => [p.displayName, p.income, p.expense, p.balance]),
    ['项目合计', r.projectIncome, r.projectExpense, r.projectBalance],
    [],
    [
      '参与人（元）', '收入', '支出', '个人净额', '补回亏损', '上缴盈余',
      '份数', '利润分成', '亏损承担', '净结算（正应收，负应缴）',
    ],
    ...r.distributionRows.map((p) => [
      p.displayName, p.income, p.expense, p.personalBalance, p.personalDeficit, p.personalSurplus,
      p.ratio, p.profitShare, p.deficitShare, p.result,
    ]),
    [
      '参与人合计', r.partnerIncome, r.partnerExpense, r.partnerIncome - r.partnerExpense,
      r.personalDeficit, r.personalSurplus, r.ratioTotal, r.profit, r.deficit, r.projectBalance,
    ],
  ]
  return rpSaveCSV([ledger.bookName, '利润分成', period, source], rows, [1, 2, 3, 4, 5, 7, 8, 9])
}
function rpSaveCSV(parts, rows, amountColumns) {
  const filename = parts.join('-').replace(/[\\/:*?"<>|]/g, '_') + '.csv'
  const csv = rpEncode(rows, amountColumns)
  if (isMobile) {
    return window
      .saveMobileCSV(filename, csv)
      .catch((err) => toast(/cancel|取消/i.test(err.message) ? '已取消' : '无法分享 CSV，请检查文件权限'))
  }
  const link = document.createElement('a'),
    url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8;' }))
  link.download = filename
  link.href = url
  document.body.append(link)
  link.click()
  link.remove()
  setTimeout(() => URL.revokeObjectURL(url), 30000)
  toast('已生成 ' + (rows.length - 1) + ' 行数据')
}
function rpAction(k, v) {
  const num = Number(v)
  switch (k) {
    case 'rp-type':
      reportType = num
      break
    case 'rp-chart':
      rpPie = !!num
      break
    case 'rp-target':
      rpBType = num
      break
    case 'rp-all':
      return flow({ t: num })
    case 'rp-drill':
      return rpDrill(...v.split('-').map(Number))
    case 'rp-parent': {
      const [t, i] = v.split('-').map(Number),
        g = rpGroup(monthly(), t)[i]
      closeSheet()
      return flow({ t, c: g.c })
    }
    case 'rp-item': {
      const [t, i, j] = v.split('-').map(Number),
        g = rpGroup(monthly(), t)[i]
      closeSheet()
      return flow({ t, c: rpGroup(g.rows, t, (c) => c)[j].c })
    }
    case 'rp-edit':
      show(
        sheetTitle('设置' + (rpBType ? '收入目标' : '总预算')) +
          '<div class="rp"><p class="rp-note">' +
          monthText(month) +
          ' · 金额（元）</p><input id="rp-n" aria-label="金额" type="text" inputmode="decimal" placeholder="0.00" value="' +
          (rpGoal() ? (rpGoal() / 100).toFixed(2) : '') +
          '">' +
          btn('rp-set', '保存', 'rp-submit') +
          '</div>',
      )
      $('rp-n').select()
      return
    case 'rp-set': {
      const val = $('rp-n').value.trim()
      if (!/^\d{1,9}(\.\d{1,2})?$/.test(val) || Number(val) <= 0)
        return toast('请输入大于零的金额，最多两位小数')
      const n = Math.round(Number(val) * 100)
      if (onlineMode) return submitChange({ type: 'budget', month, kind: rpBType, n })
      rpBudgets.set(rpBudgetKey(), n)
      closeSheet()
      toast('已保存')
      break
    }
    case 'rp-reportout':
      rpEx = {
        mode: 1,
        period: month === ym(today) ? 0 : 4,
        from: month + '-01',
        to: date(new Date(+month.slice(0, 4), +month.slice(-2), 0)),
      }
      return screen('数据导出')
    case 'rp-mode':
      rpEx.mode = num
      break
    case 'rp-clear':
      rpEx = { mode: rpEx.mode, period: 2, from: ym(today) + '-01', to: today }
      break
    case 'rp-choose':
      return rpPick(v)
    case 'rp-pick': {
      const [field, index] = v.split('-')
      if (field === 'period' && index === '4') {
        return show(
          sheetTitle('自定义周期') +
            '<div class="rp"><label>开始日期<input id="rp-from" type="date" min="1900-01-01" max="2199-12-31" value="' +
            rpEx.from +
            '"></label><label>结束日期<input type="date" id="rp-to" min="1900-01-01" max="2199-12-31" value="' +
            rpEx.to +
            '"></label>' +
            btn('rp-dates', '确定', 'rp-submit') +
            '</div>',
        )
      }
      rpEx[field] = index === 'all' ? null : Number(index)
      closeSheet()
      break
    }
    case 'rp-dates': {
      const from = $('rp-from').value,
        to = $('rp-to').value
      if (
        !from ||
        !to ||
        from.length !== 10 ||
        to.length !== 10 ||
        from > to ||
        from < '1900-01-01' ||
        to > '2199-12-31'
      )
        return toast('请选择有效的起止日期')
      Object.assign(rpEx, { period: 4, from, to })
      closeSheet()
      break
    }
    case 'rp-save':
      return rpDownload()
    default:
      return
  }
  paint()
}
