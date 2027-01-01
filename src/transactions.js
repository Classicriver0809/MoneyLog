const trColor = (t) => ['trout', 'trin', 'trmove'][t],
  trMoney = (x) => '<span class="' + trColor(x.t) + '">' + money(x.n) + '</span>'
const trOpts = (a, s, all = '') =>
  (all ? '<option value="">' + all + '</option>' : '') +
  a
    .map((n, i) => '<option value="' + i + '" ' + (i === s ? 'selected' : '') + '>' + esc(n) + '</option>')
    .join('')
function trSubpanel(title, contents) {
  let panel = document.createElement('div')
  panel.className = 'trsubpanel'
  panel.innerHTML =
    '<section class="sheet">' +
    sheetTitle(title).replace('data-go="close"', 'data-go="trEdit"') +
    contents +
    '</section>'
  panel.addEventListener('click', (e) => {
    if (e.target === panel) panel.remove()
  })
  layer.append(panel)
}
const trIcon = (a, k, label) => btn(a, icon(k, 22, 1.6), 'icon', label)
const trEditable = (x) =>
  !onlineMode || (x.id > 0 && (stManageAll() || (stRoleFor(active) === '成员' && x.p === active)))
const trTools = (x) =>
  !trEditable(x)
    ? ''
    : '<div class="trtools" inert>' +
      btn('trCopy:' + x.id, '复制') +
      btn('edit:' + x.id, '编辑') +
      (x.t === 0 && x.n > 0 ? btn('trRefund:' + x.id, '退款') : '') +
      btn('delete:' + x.id, '删除') +
      '</div>'
function items(a) {
  return a.length
    ? a
        .map((x) => {
          let note = esc(x.note || ''),
            name = esc(people[x.p]),
            account = esc(accts[x.a]) + (x.t === 2 ? ' → ' + esc(accts[x.b]) : '')
          return (
            '<div class="trswipe">' +
            trTools(x) +
            btn(
              'detail:' + x.id,
              mark(x.c) +
                '<div class="grow"><b>' +
                (x.n < 0 ? '退款 · ' : '') +
                esc(x.c) +
                '</b>' +
                (note ? '<p>' + note + '</p>' : '') +
                '<div class="trsub">' +
                avatar(x.p, 14) +
                name +
                '　' +
                account +
                (x.time ? ' · ' + esc(x.time) : '') +
                '</div></div>' +
                trMoney(x),
              'trpart',
            ) +
            '</div>'
          )
        })
        .join('')
    : empty()
}
let trSwipe = null,
  trSkip = 0
document.addEventListener('pointerdown', (e) => {
  const r = e.target.closest('.trswipe')
  document.querySelectorAll('.trswipe.reveal').forEach((n) => {
    if (n !== r) {
      n.classList.remove('reveal')
      n.querySelector('.trtools').inert = true
    }
  })
  trSwipe =
    r && r.querySelector('.trtools') && e.target.closest('.trpart') ? { r, x: e.clientX, y: e.clientY } : null
})
document.addEventListener('pointerup', (e) => {
  const s = trSwipe
  trSwipe = null
  if (!s) return
  let dx = e.clientX - s.x
  if (Math.abs(dx) > 32 && Math.abs(dx) > Math.abs(e.clientY - s.y)) {
    s.r.classList.toggle('reveal', dx < 0)
    s.r.querySelector('.trtools').inert = dx >= 0
    trSkip = Date.now() + 350
  }
})
document.addEventListener(
  'click',
  (e) => {
    if (e.target.closest('.trpart') && Date.now() < trSkip) e.stopImmediatePropagation()
  },
  true,
)
function filtered() {
  let f = filter
  let a = ordered().filter(
    (x) =>
      (f.d
        ? x.d === f.d
        : f.from || f.to || f.start || f.end
          ? x.d >= (f.from || f.start || '') && x.d <= (f.to || f.end || '9999')
          : f.all || ym(x.d) === month) &&
      (f.t == null || x.t === f.t) &&
      (f.p == null || x.p === f.p) &&
      (f.m == null || (x.m || 0) === f.m) &&
      (f.j == null || (x.j || 0) === f.j) &&
      (!f.c || x.c === f.c || parentCat(x.c) === f.c) &&
      (f.a == null || f.a === x.a || (x.t === 2 && f.a === x.b)) &&
      (!f.min || Math.abs(x.n) >= Math.round(f.min * 100)) &&
      (!f.max || Math.abs(x.n) <= Math.round(f.max * 100)) &&
      (!f.q ||
        [x.c, people[x.p], accts[x.a], merchants[x.m], projects[x.j], x.note]
          .join(' ')
          .toLowerCase()
          .includes(f.q.toLowerCase())),
  )
  return f.asc ? a.reverse() : a
}
function grouped() {
  const a = filtered(),
    ds = [...new Set(a.map((x) => x.d))],
    income = sum(a, 1),
    out = sum(a, 0)
  const tags = [
    filter.c,
    accts[filter.a],
    people[filter.p],
    projects[filter.j],
    merchants[filter.m],
    types[filter.t],
    filter.d,
    filter.min || filter.max ? (filter.min || '0') + ' ~ ' + (filter.max || '不限') + '元' : '',
    filter.from || filter.start
      ? (filter.from || filter.start) + ' 至 ' + (filter.to || filter.end || '今')
      : '',
    filter.search ? '' : filter.q,
  ].filter(Boolean)
  const label = filter.d
    ? md(filter.d)
    : filter.all || filter.from || filter.start
      ? '所选范围'
      : Number(month.slice(5)) + '月'
  return (
    '<div class="trsummary">' +
    btn(
      'trTime',
      '<div>' +
        label +
        (label.endsWith('月') ? '<br><small>' + month.slice(0, 4) + '</small>' : '') +
        '</div>' +
        icon('down', 14),
      'trdate',
    ) +
    '<div class="end"><div><small>结余　</small>' +
    money(income - out) +
    '</div><div><span class="trin">收入 ' +
    money(income) +
    '</span>　<span class="trout">支出 ' +
    money(out) +
    '</span></div></div></div>' +
    (tags.length ? '<div class="trchips">' + btn('trClear', esc(tags.join(' · ')) + '　×') + '</div>' : '') +
    (ds.length
      ? ds
          .map(
            (d) =>
              '<div class="trday">' +
              (filter.all || filter.from || filter.start
                ? d.slice(0, 4) + '年' + md(d)
                : d.slice(-2) + '日') +
              '　周' +
              weekNames[dow(d)] +
              '</div>' +
              items(a.filter((x) => x.d === d)),
          )
          .join('')
      : empty('没有符合条件的流水'))
  )
}
function flows() {
  const f = filter
  $('header').innerHTML =
    '<div class="trhead">' +
    (f.search
      ? '<div class="grow"><input id="search" type="search" placeholder="输入关键词搜索流水" value="' +
        esc(f.q || '') +
        '"></div>' +
        btn('trSearchOff', '取消')
      : back() +
        '<div class="grow">全部流水</div>' +
        trIcon('trMore', 'dot', '更多操作') +
        trIcon('go:记账日历', 'calendar', '记账日历') +
        trIcon('trSearch', 'search', '搜索') +
        trIcon('new', 'plus', '记一笔')) +
    '</div>'
  $('nav').innerHTML =
    '<div class="trfoot">' +
    [
      ['trTime', f.all || f.from || f.d ? '时间' : '按月', true],
      ['trSelect:c', '分类', f.c],
      ['trSelect:a', '账户', f.a != null],
      ['trSelect:j', '项目', f.j != null],
      ['trMore', '更多', false],
    ]
      .map(([k, n, on]) => btn(k, n + icon('down', 11), on ? 'on' : ''))
      .join('') +
    '</div>'
  return '<div class="trpage" id="results">' + grouped() + '</div>'
}
function detail(x) {
  show(
    sheetTitle('流水详情') +
      '<div class="detail">' +
      mark(x.c) +
      '<h3>' +
      esc(x.c) +
      '</h3><strong>' +
      trMoney(x) +
      '</strong></div>' +
      row('日期', x.d) +
      row(x.t === 2 ? '转出账户' : '账户', esc(accts[x.a])) +
      (x.t === 2 ? row('转入账户', esc(accts[x.b])) : '') +
      row('成员', esc(people[x.p])) +
      (x.m ? row('商家', esc(merchants[x.m])) : '') +
      (x.j ? row('项目', esc(projects[x.j])) : '') +
      row('备注', esc(x.note) || '无') +
      (x.photo ? '<img class="trpic" alt="票据" src="' + esc(x.photo) + '">' : '') +
      (!trEditable(x)
        ? '<p class="hint">' +
          (x.id < 0 ? '刚记录的流水稍后可编辑。' :
            stRoleFor(active) === '成员' ? '这笔流水由其他成员记录，只能查看。' : '当前角色只可查看账本。') +
          '</p>'
        : '<div class="flex tracts">' +
          btn('trCopy:' + x.id, '复制', 'act secondary') +
          (x.t === 0 && x.n > 0 ? btn('trRefund:' + x.id, '退款', 'act secondary') : '') +
          btn('delete:' + x.id, '删除', 'act danger') +
          btn('edit:' + x.id, '编辑', 'act') +
          '</div>'),
  )
}
function trFilter() {
  const f = filter
  const field = (label, id, a, n) =>
    '<label class="trselectrow"><span>' +
    label +
    '</span><select id="tr' +
    id +
    '">' +
    trOpts(a, n, '全部') +
    '</select></label>'
  show(
    sheetTitle('筛选') +
      '<div class="trpanel">' +
      field(
        '时间',
        'range',
        [monthText(month), '全部时间', '今天', '本周', '本年', '自定义'],
        f.d || f.from || f.start ? 5 : f.all ? 1 : 0,
      ).replace('<option value="">全部</option>', '') +
      '<div id="trdates" style="display:' +
      (f.d || f.from || f.start ? 'block' : 'none') +
      '"><label class="trselectrow">开始日期<input id="trfrom" type="date" value="' +
      (f.d || f.from || f.start || month + '-01') +
      '"></label><label class="trselectrow">结束日期<input type="date" id="trto" value="' +
      (f.d || f.to || f.end || today) +
      '"></label></div>' +
      field('分类', 'c', cats.flat(), cats.flat().indexOf(f.c)) +
      field('账户', 'a', accts, f.a) +
      field('流水类型', 't', types, f.t) +
      field('成员', 'p', people, f.p) +
      field('商家', 'm', merchants, f.m) +
      field('项目', 'j', projects, f.j) +
      '<div class="trselectrow"><span>金额</span><input type="number" id="trmin" min="0" placeholder="最低" value="' +
      (f.min || '') +
      '"> — <input type="number" id="trmax" min="0" placeholder="最高" value="' +
      (f.max || '') +
      '"></div><label class="trselectrow"><span>备注</span><input id="trq" placeholder="请输入关键词" value="' +
      esc(f.q || '') +
      '"></label><div class="flex">' +
      btn('trClear', '重置', 'act secondary') +
      btn('trApply', '确定', 'act') +
      '</div></div>',
  )
  $('trrange').onchange = () => ($('trdates').style.display = $('trrange').value === '5' ? 'block' : 'none')
}
function trApply() {
  let val = (id) => $('tr' + id).value,
    f = { min: val('min'), max: val('max'), q: val('q').trim(), asc: filter.asc }
  for (let k of ['p', 't', 'a', 'j', 'm', 'c'])
    if (val(k) !== '') f[k] = k === 'c' ? cats.flat()[+val(k)] : +val(k)
  if (f.min && f.max && +f.max < +f.min) return toast('最高金额不能小于最低金额')
  const r = +val('range')
  if (r === 1) f.all = true
  if (r === 2) f.d = today
  if (r === 3) {
    f.from = shift(today, -((dow(today) + 6) % 7))
    f.to = shift(f.from, 6)
  }
  if (r === 4) {
    f.from = today.slice(0, 4) + '-01-01'
    f.to = today.slice(0, 4) + '-12-31'
  }
  if (r === 5) {
    f.from = val('from')
    f.to = val('to')
    if (!f.from || !f.to || f.from > f.to) return toast('请选择有效日期范围')
  }
  filter = f
  closeSheet()
  paint()
  main.scrollTop = 0
}
const trAccents = ['#4caaa9', '#d97b62', '#5082ad']
const trCategories = new WeakMap()
function trDraft(t) {
  const { a, b } = form
  return {
    ...form,
    t,
    c: trCategories.get(form)?.[t] ?? cats[t][0],
    b: a === b ? (a === 0 ? 1 : 0) : b,
  }
}
function trBody(f) {
  const pick = (k, n, a) =>
    '<label><span>' +
    esc(k === 'p' ? a[f[k]] : f[k] ? a[f[k]] : n) +
    '</span><select aria-label="' +
    n +
    '" data-field="' +
    k +
    '">' +
    trOpts(a, f[k] || 0) +
    '</select></label>'
  const acc = (k, n) =>
    '<label class="trline"><span>' +
    icon('wallet', 16) +
    n +
    '</span><select aria-label="' +
    n +
    '" data-field="' +
    k +
    '">' +
    trOpts(
      accts.map((a) => a + ' (CNY)'),
      f[k],
    ) +
    '</select></label>'
  const parent = parentCat(f.c)
  return (
    '<div class="tramount"><div id="amt" class="grow">' +
      (f.num || '0.00') +
      '</div>' +
      (onlineMode ? '' : btn('trPhoto', icon('pencil', 19) + (f.photo ? '移除图片' : '附图'))) +
      '<input hidden type="file" id="trFile" accept="image/png,image/jpeg,image/webp"></div>' +
      (f.t === 2
        ? acc('a', '转出') + acc('b', '转入')
        : btn(
            'trCats',
            '<span>' +
              icon('bars', 16) +
              '分类</span><span>' +
              (parent && parent !== f.c ? esc(parent) + icon('right', 14) : '') +
              esc(f.c) +
              '</span>',
            'trline',
          ) + acc('a', '账户')) +
      '<label class="trline"><span>' +
      icon('list', 16) +
      '备注</span><input placeholder="…" aria-label="备注" data-field="note" value="' +
      esc(f.note) +
      '" maxlength="120"></label><div class="trfields"><label><span>' +
      (f.d === today ? '今天' : '') +
      md(f.d) +
      '</span><input type="date" aria-label="日期" data-field="d" value="' +
      f.d +
      '" min="1900-01-01" max="2199-12-31"></label>' +
      (!onlineMode && stManageAll() ? pick('p', '成员', people) : '<label>' + esc(people[f.p]) + '</label>') +
      pick('m', '商家', merchants) +
      pick('j', '项目', projects) +
      '</div>' +
      (f.photo ? '<img class="trpic" alt="票据" src="' + esc(f.photo) + '">' : '')
  )
}
function editor() {
  const f = form,
    ts = types.slice(0, simpleMode && !f.id ? 2 : 3),
    modes = (br) =>
      ts.map((n, i) => btn('kind:' + i, br ? n.split('').join('<br>') : n, i === f.t ? 'on' : '')).join('')
  show(
    '<section class="trsection" role="dialog" aria-label="记一笔" style="--accent:' +
      trAccents[f.t] + ';--page:' + f.t +
      '"><div class="trtop">' +
      trIcon('close', 'back', '返回') +
      '<div class="grow">' +
      (f.id ? '编辑流水' : '记一笔') +
      '</div>' +
      btn('trTemplate', '常用模板', 'trcustom') +
      btn('save', icon('tick', 19), 'trsave', '保存') +
      '</div><div class="trtabs">' +
      modes(false) +
      '</div><div class="trviewport"><div class="trtrack">' +
      ts.map((_, i) =>
        '<div class="trbody" style="--accent:' + trAccents[i] + '"' +
        (i === f.t ? '>' + trBody(f) : ' inert>') + '</div>',
      ).join('') +
      '</div></div><div class="trfill"></div><div class="trpadbar">' +
      btn('trToggle', icon('down', 20), '', '切换键盘') +
      '</div><div class="trpad" id="trpad"><div class="trmodes">' +
      modes(true) +
      '</div><div class="trdigits">' +
      ['7', '8', '9', '4', '5', '6', '1', '2', '3', '.', '0', '退格']
        .map((n) => btn('key:' + n, n === '退格' ? icon('del', 20) : n, '', n))
        .join('') +
      '</div><div class="trmath">' +
      btn('key:-', '−') +
      btn('key:+', '+') +
      btn('save', '确<br>定', '', '确定') +
      '</div></div></section>',
    true,
  )
  $('trpad').onclick = trKeyFeedback
  const section = layer.querySelector('.trsection')
  if (section) trBindSwipe(section, ts.length)
  trBindFields()
}
function trBindFields() {
  const f = form
  layer.querySelectorAll('[data-field]').forEach(
    (el) =>
      (el.onchange = () => {
        const k = el.dataset.field
        if (['a', 'b', 'p', 'm', 'j'].includes(k)) form[k] = +el.value
        if (k === 'd') form.d = el.value || today
        if (['m', 'j', 'p', 'd'].includes(k)) editor()
      }),
  )
  $('trFile').onchange = () => {
    const file = $('trFile').files[0]
    if (!file) return
    if (file.size > 3e6 || !/^image\/(png|jpeg|webp)$/.test(file.type))
      return toast('请选择小于 3 MB 的 JPG、PNG 或 WebP 图片')
    f.photo = URL.createObjectURL(file)
    editor()
  }
}
function trPreview(section) {
  // Only the current panel owns IDs, input bindings and actions.
  section.querySelectorAll('.trbody').forEach((panel, t) => {
    if (t === form.t) return
    panel.inert = true
    panel.innerHTML = trBody(trDraft(t))
    panel.querySelectorAll('input,select').forEach((el) => {
      if (!el.closest('.trline')) return el.remove()
      const value = document.createElement('span')
      value.className = 'trpreview'
      value.textContent = el.selectedOptions?.[0]?.text ?? (el.value || el.placeholder)
      el.replaceWith(value)
    })
    panel.querySelectorAll('[id],[data-go]').forEach((el) => {
      el.removeAttribute('id')
      el.removeAttribute('data-go')
    })
  })
}
function trSwitchKind(t) {
  if (!form || t === form.t || !cats[t] || (t === 2 && simpleMode && !form.id)) return
  if (!trCategories.has(form)) trCategories.set(form, [])
  trCategories.get(form)[form.t] = form.c
  Object.assign(form, trDraft(t))
  const section = layer.querySelector('.trsection')
  if (!section) return editor()
  trPreview(section)
  const panel = section.querySelectorAll('.trbody')[t]
  panel.inert = false
  panel.innerHTML = trBody(form)
  trBindFields()
  section.style.setProperty('--accent', trAccents[t])
  section.style.setProperty('--page', t)
  section.querySelectorAll('[data-go^="kind:"]').forEach((button) => {
    button.classList.toggle('on', button.dataset.go === 'kind:' + t)
  })
}
function trBindSwipe(section, count) {
  const track = section.querySelector('.trtrack')
  let drag, skipTap = false
  section.addEventListener('pointerdown', (event) => {
    if (!event.isPrimary || event.button !== 0) return
    skipTap = false
    const { clientX: x, clientY: y, target } = event
    // Leave both system back edges, text editing and native pickers alone.
    if (x <= 22 || x >= innerWidth - 22 || target.closest('input,select')) return
    if (!target.closest('.trtabs,.trviewport,.trfill')) return
    const tab = target.closest('.trtabs [data-go^="kind:"]')
    drag = { id: event.pointerId, x, y, time: event.timeStamp, tab }
  })
  section.addEventListener('pointermove', (event) => {
    if (!drag || event.pointerId !== drag.id) return
    const dx = event.clientX - drag.x, dy = event.clientY - drag.y
    if (!drag.width) {
      if (Math.max(Math.abs(dx), Math.abs(dy)) < 7) return
      if (Math.abs(dx) < 1.35 * Math.abs(dy)) {
        drag = null
        return
      }
      section.setPointerCapture(event.pointerId)
      skipTap = true
      const box = track.getBoundingClientRect()
      drag.width = box.width
      // Pick up a still-moving slide at its displayed position.
      drag.start = (track.parentElement.getBoundingClientRect().left - box.left) / box.width
      trPreview(section)
      section.classList.add('trdrag')
    }
    const page = drag.start - dx / drag.width
    const limit = Math.max(0, Math.min(count - 1, page))
    section.style.setProperty('--page', limit + 0.1 * Math.tanh((page - limit) * 3))
  })
  function end(event) {
    if (!drag || event.pointerId !== drag.id) return
    // A child button loses its implicit capture when the editor takes over.
    if (event.type === 'lostpointercapture' && event.target !== section) return
    const ended = drag
    drag = null
    if (!ended.width) {
      // A native click may be suppressed immediately after a touch drag.
      if (event.type === 'pointerup' && event.pointerType === 'touch' && ended.tab &&
          Math.hypot(event.clientX - ended.x, event.clientY - ended.y) < 7) {
        skipTap = true
        action(ended.tab.dataset.go)
      }
      return
    }
    const dx = ended.x - event.clientX
    const distance = Math.abs(dx)
    const flick = distance >= 28 && distance > (event.timeStamp - ended.time) * 0.5
    section.classList.remove('trdrag')
    if (event.type === 'pointerup' && (distance > 0.23 * ended.width || flick)) {
      const t = form.t + Math.sign(dx)
      if (t >= 0 && t < count) action('kind:' + t)
    }
    section.style.setProperty('--page', form.t)
  }
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) section.addEventListener(type, end)
  section.addEventListener('click', (event) => {
    if (skipTap && event.detail) {
      event.preventDefault()
      event.stopPropagation()
    }
  }, true)
}
let trKeyRelease
function trKeyFeedback(e) {
  const key = e.target.closest('button[data-go^="key:"]')
  if (!key) return
  // Keep quick taps visible after :active ends. The existing click handler owns input.
  clearTimeout(trKeyRelease)
  e.currentTarget.querySelector('.trpressed')?.classList.remove('trpressed')
  key.classList.add('trpressed')
  trKeyRelease = setTimeout(() => key.classList.remove('trpressed'), 80)
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return
  if (window.moneylogTap) window.moneylogTap()
  else navigator.vibrate?.(10)
}
function keypad(k) {
  if (!form || !$('amt') || layer.querySelector('.trsubpanel')) return
  let v = form.num
  if (k === '退格') v = v.slice(0, -1)
  else if (k === '清空') v = ''
  else if (k === '+' || k === '-') {
    if (!v) return
    v = v.replace(/[+-]$/, '') + k
  } else {
    v = (v + k).replace(/(^|[+-])\./g, '$10.').replace(/(^|[+-])0+(?=\d)/g, '$1')
    if (!/^\d{1,9}(\.\d{0,2})?([+-]\d{1,9}(\.\d{0,2})?)*$/.test(v) || v.length > 30) return
  }
  form.num = v
  $('amt').textContent = v || '0.00'
}
const trLog = (s) => (typeof logOp === 'function' ? logOp(s) : logEvent(s))
function commit() {
  let { num, ...x } = form
  if (!canSaveTransaction(x)) return
  if (x.refId) {
    let original = book.find((y) => y.id === x.refId)
    if (original && x.c !== original.c) return toast('退款分类需与原支出一致')
  }
  let amount = (num.match(/[+-]?\d+(?:\.\d*)?/g) || []).reduce((a, v) => a + Math.round(Number(v) * 100), 0)
  if (amount <= 0 || amount > 99999999999 || /[+-]$/.test(num)) return toast('请输入有效金额')
  if (!x.d || x.d < '1900-01-01' || x.d > '2199-12-31' || x.d.length !== 10) return toast('请选择有效日期')
  if (x.t === 2 && x.a === x.b) return toast('转出和转入账户需不同')
  x.m = +(x.m || 0)
  x.j = +(x.j || 0)
  if (x.refId) {
    let src = book.find((y) => y.id === x.refId)
    if (
      !src ||
      x.t !== 0 ||
      amount > src.n + book.filter((y) => y.refId === src.id && y.id !== x.id).reduce((s, y) => s + y.n, 0)
    )
      return toast('退款金额超过可退金额')
    x.n = -amount
  } else x.n = amount
  if (onlineMode) {
    if (!x.id) x.time = new Date().toTimeString().slice(0, 5)
    return submitChange({ type: 'save', entry: x }, '已保存 · ' + x.c + ' ' + money(x.n) + ' 元')
  }
  let editing = !!x.id
  if (editing) {
    if (book.some((y) => y.refId === x.id)) return toast('请先处理关联退款')
    book[book.findIndex((y) => y.id === x.id)] = x
  } else {
    x.id = ++serial
    x.time = new Date().toTimeString().slice(0, 5)
    book.push(x)
  }
  trLog((editing ? '编辑' : '新增') + ' · ' + x.c + ' ' + money(x.n) + ' 元')
  closeSheet()
  paint()
  toast('已保存 · ' + x.c + ' ' + money(x.n) + ' 元')
}
function transactionAction(k, v, i, x) {
  let f = filter
  switch (k) {
    case 'new':
      form = {
        t: 0,
        p: active,
        d: view === '记账日历' ? calDate : f.d || date(new Date()),
        a: f.a ?? 0,
        b: f.a === 1 ? 0 : 1,
        m: f.m || 0,
        j: f.j || 0,
        c: cats[0][0],
        note: '',
        num: '',
      }
      editor()
      break
    case 'edit':
      form = { ...x, num: String(Math.abs(x.n) / 100) }
      editor()
      break
    case 'trCopy':
      if (simpleMode && x.t === 2) {
        toast('请在标准模式下复制转账')
        break
      }
      form = { ...x, id: undefined, d: date(new Date()), p: active, num: String(Math.abs(x.n) / 100) }
      delete form.refId
      editor()
      break
    case 'trRefund': {
      let left = x.n + book.filter((y) => y.refId === x.id).reduce((s, y) => s + y.n, 0)
      if (left <= 0) {
        toast('已全部退款')
        break
      }
      form = {
        ...x,
        id: undefined,
        refId: x.id,
        d: today,
        p: active,
        num: String(left / 100),
        note: '退款 · ' + x.c,
      }
      editor()
      break
    }
    case 'remove':
      if (book.some((y) => y.refId === i)) {
        toast('请先删除关联退款')
        break
      }
      trash.push(x)
      book = book.filter((y) => y.id !== i)
      trLog('删除 · ' + x.c)
      closeSheet()
      paint()
      toast('已移入流水回收站')
      break
    case 'trCats':
      trSubpanel(
        '选择分类',
        '<div class="trlist">' +
          cats[form.t].map((n, j) => btn('cat:' + j, mark(n) + esc(n), form.c === n ? 'on' : '')).join('') +
          '</div>',
      )
      break
    case 'trTemplate':
      trSubpanel(
        '最近使用',
        ordered()
          .filter((y) => y.n > 0 && (!simpleMode || y.t !== 2))
          .slice(0, 6)
          .map((y) => btn('trCopy:' + y.id, esc(y.c) + '　' + money(y.n) + ' 元', 'trchoice'))
          .join('') + btn('trEdit', '继续记账', 'trchoice'),
      )
      break
    case 'trEdit':
      layer.querySelector('.trsubpanel')?.remove()
      break
    case 'trPhoto':
      if (form.photo) {
        delete form.photo
        editor()
      } else $('trFile').click()
      break
    case 'trToggle':
      $('trpad').style.display = $('trpad').style.display === 'none' ? 'grid' : 'none'
      break
    case 'trSearch':
      f.search = true
      paint()
      $('search').focus()
      break
    case 'trSearchOff':
      delete f.search
      delete f.q
      paint()
      break
    case 'trMore':
      show(
        sheetTitle('更多操作') +
          btn('go:数据导出', '流水导出', 'trchoice') +
          btn('trFilter', '筛选', 'trchoice') +
          btn('trSort', f.asc ? '排序 · 切换为最新在前' : '排序 · 切换为最早在前', 'trchoice') +
          btn('close', '取消', 'trchoice'),
      )
      break
    case 'trFilter':
      trFilter()
      break
    case 'trApply':
      trApply()
      break
    case 'trSort':
      f.asc = !f.asc
      closeSheet()
      paint()
      break
    case 'trTime':
      show(
        sheetTitle('选择时间') +
          '<input id="trmonth" type="month" value="' +
          month +
          '" min="1900-01" max="2199-12">' +
          btn('trMonth', '确定', 'act wide') +
          btn('trAll', '全部时间', 'trchoice') +
          btn('trFilter', '自定义筛选', 'trchoice'),
      )
      break
    case 'trMonth':
      if (!$('trmonth').value || !$('trmonth').checkValidity()) return toast('请选择有效月份') || true
      month = $('trmonth').value
      delete f.all
      for (let key of ['d', 'start', 'end', 'from', 'to']) delete f[key]
      closeSheet()
      paint()
      break
    case 'trAll':
      filter = { all: true }
      closeSheet()
      paint()
      break
    case 'trClear':
      filter = {}
      closeSheet()
      paint()
      break
    case 'trSelect': {
      let a = { c: cats.flat(), a: accts, j: projects, p: people, m: merchants }[v]
      show(
        sheetTitle('选择' + { c: '分类', a: '账户', j: '项目', p: '成员', m: '商家' }[v]) +
          btn('trPick:' + v + '-all', '全部', 'trchoice') +
          a.map((s, n) => btn('trPick:' + v + '-' + n, esc(s), 'trchoice')).join('') +
          (v === 'j'
            ? btn('trSelect:p', '按成员选择', 'trchoice') + btn('trSelect:m', '按商家选择', 'trchoice')
            : ''),
      )
      break
    }
    case 'trPick': {
      let [key, n] = v.split('-')
      if (n === 'all') delete f[key]
      else f[key] = key === 'c' ? cats.flat()[+n] : +n
      closeSheet()
      paint()
      break
    }
    default:
      return false
  }
  return true
}
