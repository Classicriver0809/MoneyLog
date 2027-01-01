const ordered = () => book.slice().sort((a, b) => b.d.localeCompare(a.d) || b.id - a.id),
  monthly = () => ordered().filter((x) => ym(x.d) === month),
  sum = (arr, t) => arr.reduce((s, x) => s + (x.t === t ? x.n : 0), 0)
const btn = (action, inside, cl = '', label = '') =>
  `<button type="button" class="${cl}" data-go="${action}" ${label ? 'aria-label="' + label + '"' : ''}>${inside}</button>`
const back = () => btn('back', icon('back', 23), 'icon', '返回'),
  more = (a, label = '全部') => btn(a, label + icon('right', 14), 'more'),
  row = (a, b, c = '') =>
    `<div class="row"><span class="muted">${a}</span><span class="grow end ${c}">${b}</span></div>`,
  empty = (s = '暂无流水') => `<div class="empty">${icon('list', 32)}${s}</div>`
const tabs = (labels, idx, key) =>
  '<div class="tabs">' +
  labels.map((n, i) => btn(key + ':' + i, n, idx === i ? 'sel' : '')).join('') +
  '</div>'
const months = () =>
  '<div class="month">' +
  btn('month:-1', icon('back', 18), 'icon', '上个月') +
  btn('thismonth', '<strong>' + monthText(month) + '</strong>', '', '返回当前月份') +
  btn('month:1', icon('right', 18), 'icon', '下个月') +
  '</div>'
function toast(s) {
  clearTimeout(timer)
  $('toast').textContent = s
  timer = setTimeout(() => ($('toast').textContent = ''), 2100)
}
function screen(v, save = true, reset = true) {
  if (save && view !== v) historyStack.push({ view, filter: { ...filter }, month, scroll: main.scrollTop })
  if (reset) {
    filter = {}
    if (v === '首页') month = ym(today)
  }
  view = v
  closeSheet()
  paint()
  main.scrollTop = 0
}
const parentSheets = []
function closeSheet() {
  parentSheets.length = 0
  layer.innerHTML = ''
  form = null
  ;['main', 'nav', 'header'].forEach((k) => ($(k).inert = false))
}
function show(html, full = false) {
  // Keep a detail sheet when opening its editor, but never stack editor redraws.
  if (layer.firstElementChild?.classList.contains('sheet')) parentSheets.push(layer.firstElementChild)
  layer.innerHTML = full
    ? html
    : '<section class="sheet" role="dialog" aria-modal="true"><div class="handle"></div>' +
      html +
      '</section>'
  ;['main', 'nav', 'header'].forEach((k) => ($(k).inert = true))
}
function sheetTitle(s) {
  return (
    '<div class="between"><h2>' + s + '</h2>' + btn('close', icon('close', 19), 'icon', '关闭') + '</div>'
  )
}
function summary(a) {
  let out = sum(a, 0),
    inc = sum(a, 1)
  return (
    '<div class="summary">' +
    [out, inc, inc - out]
      .map((n, i) => '<div><small>' + ['支出', '收入', '结余'][i] + '</small><b>' + money(n) + '</b></div>')
      .join('') +
    '</div>'
  )
}
const options = (labels, i, all = '') =>
  (all ? '<option value="">' + all + '</option>' : '') +
  labels
    .map((n, j) => '<option value="' + j + '" ' + (j === i ? 'selected' : '') + '>' + n + '</option>')
    .join('')
function accounts() {
  let balances = onlineMode || currentBook ? [0, 0, 0, 0] : [1540000, 95600, 1580000, 720000]
  for (let x of book) {
    balances[x.a] += x.t === 1 ? x.n : -x.n
    if (x.t === 2) balances[x.b] += x.n
  }
  return (
    '<section class="hero"><div>账户总余额（元）</div><strong>' +
    money(balances.reduce((s, n) => s + n, 0)) +
    '</strong><small style="color:#895124">' +
    (onlineMode ? '按账本流水计算，期初为零' : '含演示期初余额') +
    '</small></section><section class="box">' +
    accts
      .map((a, i) =>
        btn(
          'acct:' + i,
          badge('wallet', [2, 1, 4, 0][i]) +
            '<b class="grow">' +
            a +
            '</b><b>' +
            money(balances[i]) +
            '</b>' +
            icon('right', 15),
          'row',
        ),
      )
      .join('') +
    '</section><p class="hint">点击账户查看当月明细。账户名称仅用作分类，未连接支付平台。</p>'
  )
}
function ask(label, msg, action) {
  show(
    sheetTitle(label) +
      '<p style="margin:18px 0">' +
      msg +
      '</p><div class="flex">' +
      btn('close', '取消', 'act secondary') +
      btn(action, '确认', 'act danger') +
      '</div>',
  )
}
function flow(f, m = month) {
  closeSheet()
  if (view !== '流水') historyStack.push({ view, filter: { ...filter }, month, scroll: main.scrollTop })
  filter = f
  month = m
  view = '流水'
  paint()
  main.scrollTop = 0
}
