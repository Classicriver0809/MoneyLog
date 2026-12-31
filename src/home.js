const nDays = (m) => new Date(+m.slice(0, 4), +m.slice(-2), 0).getDate()
function paint() {
  if (onlineMode && unavailable) return showOfflineView()
  const home = view === '首页',
    name =
      {
        成员: '成员与角色管理',
        设置: bookName,
        账本列表: '我的账本',
        记账日历: '记账日历',
        账户: '账户管理',
      }[view] || view
  let leading = home
    ? btn(
        'go:账本列表',
        icon('back', 22, 1.5) +
          '<h1>' +
          esc(bookName) +
          '</h1><span class="demo">' +
          (onlineMode
            ? '<span id="syncState">' + (unavailable ? '同步暂停' : esc(stRoleFor(active))) + '</span>'
            : remembered
              ? '本机试用'
              : '演示') +
          '</span>',
        'flex',
        '切换账本',
      )
    : back() + '<h2 class="grow">' + esc(name) + '</h2>'
  let trailing = home
    ? btn(
        'go:成员',
        people
          .slice(0, 3)
          .map((_, i) => avatar(i))
          .join(''),
        'avatars',
        '查看成员',
      )
    : view === '成员'
      ? btn('go:角色管理', '角色管理', 'minor')
      : btn('home', icon('house', 20, 1.5), 'icon', '回首页')
  $('header').innerHTML = '<div class="bar">' + leading + trailing + '</div>'
  $('nav').innerHTML = home
    ? ['流水', '报表', '记一笔', '成员', '设置']
        .map((n, i) =>
          btn(
            i === 2 ? 'new' : 'tab:' + n,
            (i === 2
              ? '<span>' + icon('plus', 29, 1.6) + '</span>'
              : icon(['list', 'bars', 'plus', 'members', 'gear'][i], 22)) +
              '<b style="font-weight:400">' +
              n +
              '</b>',
            i === 2 ? 'add' : '',
          ),
        )
        .join('')
    : ''
  main.innerHTML = {
    首页: homepage,
    流水: flows,
    报表: report,
    成员: members,
    设置: settings,
    账户: accounts,
    预算: budgetPage,
    记账日历: calendar,
    数据导出: exportsPage,
    商家: tags,
    项目: tags,
    账本列表: ledgerMenu,
    功能手册: guide,
    ...settingsViews,
  }[view]()
  if (onlineMode) paintSyncNotice()
}
function homePeriods() {
  const start = shift(today, -(dow(today) + 6) % 7),
    first = ym(today) + '-01',
    year = today.slice(0, 4)
  return [
    [start, shift(start, 6), '本周', 'calendar', 1],
    [first, ym(today) + '-' + nDays(ym(today)), '本月', 'budget', 6],
    [year + '-01-01', year + '-12-31', '本年', 'gift', 5],
  ]
}
function trend() {
  const m = ym(today),
    num = nDays(m),
    selected = Number(trendDay.slice(-2)) - 1,
    xx = (i) => 32 + (305 * i) / (num - 1)
  const tot = [1, 0].map((t) =>
    Array.from({ length: num }, (_, i) =>
      sum(
        book.filter((x) => x.d === m + '-' + two(i + 1)),
        t,
      ),
    ),
  )
  let hi = Math.max(10000, ...tot.flat()),
    lo = Math.min(0, ...tot.flat()),
    unit = 10 ** Math.max(2, Math.floor(Math.log10(hi - lo)) - 1)
  hi = Math.ceil(hi / unit) * unit
  lo = Math.floor(lo / unit) * unit
  const yy = (n) => 190 - (135 * (n - lo)) / (hi - lo),
    col = ['#eb755c', '#4bbbb8'],
    x = xx(selected)
  const lines = [lo, (hi + lo) / 2, hi]
    .map(
      (n) =>
        '<path d="M32 ' +
        yy(n) +
        'H337" stroke="#efeff1"/><text x="27" y="' +
        (yy(n) + 3) +
        '" text-anchor="end">' +
        (Math.abs(n) > 999900 ? (n / 100000).toFixed(1) + 'k' : Math.round(n / 100)) +
        '</text>',
    )
    .join('')
  const days = Array.from({ length: num }, (_, i) =>
    i % 4 === 0
      ? '<text x="' + xx(i) + '" y="212" text-anchor="middle">' + m.slice(-2) + '.' + two(i + 1) + '</text>'
      : '',
  ).join('')
  const series = tot
    .map(
      (arr, i) =>
        '<polyline points="' +
        arr.map((v, j) => xx(j) + ',' + yy(v)).join(' ') +
        '" fill="none" stroke="' +
        col[i] +
        '" stroke-width="2.6" stroke-linejoin="round" stroke-linecap="round"/>',
    )
    .join('')
  const pts = tot
    .map(
      (arr, i) =>
        '<circle cx="' +
        x +
        '" cy="' +
        yy(arr[selected]) +
        '" r="4" fill="' +
        col[i] +
        '" stroke="white" stroke-width="1.5"/>',
    )
    .join('')
  const tip = tot
    .map(
      (a, i) =>
        '<div><i style="background:' +
        col[i] +
        '"></i>' +
        ['收入', '支出'][i] +
        ' ' +
        money(a[selected]) +
        '</div>',
    )
    .join('')
  return (
    '<div class="trendhead"><h2>本月收支趋势</h2><small><i style="background:' +
    col[0] +
    '"></i>收入<i style="background:' +
    col[1] +
    '"></i>支出</small></div><button id="plot" class="plot" aria-label="点击折线图选择日期"><svg viewBox="0 0 350 222" preserveAspectRatio="none">' +
    lines +
    days +
    '<path d="M' +
    x +
    ' 41V190" stroke="#c9ccce"/>' +
    series +
    pts +
    '</svg><span class="tooltip" style="left:' +
    Math.max(18, Math.min(82, (x * 100) / 350)) +
    '%">' +
    tip +
    '</span></button>' +
    btn('date:' + trendDay, md(trendDay) + ' · 查看当日流水' + icon('right', 13), 'more')
  )
}
document.addEventListener('click', (e) => {
  let plot = e.target.closest('#plot')
  if (!plot) return
  let box = plot.getBoundingClientRect(),
    days = nDays(ym(today)),
    d = Math.round(((((e.clientX - box.left) / box.width) * 350 - 32) / 305) * (days - 1)) + 1
  trendDay = ym(today) + '-' + two(Math.max(1, Math.min(days, d)))
  $('trend').innerHTML = trend()
})
function homepage() {
  const daily = book.filter((x) => x.d === today),
    out = sum(daily, 0),
    inc = sum(daily, 1),
    amt = (n) => (mask ? '••••' : money(n))
  const shortcuts = [
    ['wallet', '账户', 1],
    ['bag', '商家', 5],
    ['budget', '预算', 0],
    ['book', '功能手册', 2],
    ['export', '数据导出', 4],
  ]
  const links =
    '<div class="links">' +
    shortcuts
      .map(([k, n, c]) =>
        btn(
          'go:' + n,
          '<span class="icon" style="--ink:' +
            colors[c][0] +
            ';--lite:' +
            colors[c][1] +
            '">' +
            icon(k, 23) +
            '</span>' +
            n,
        ),
      )
      .join('') +
    '</div>'
  const cover =
    '<div class="cover"><div class="between"><div class="cover-title">今日收支</div>' +
    btn('go:记账日历', icon('calendar', 19), 'mid', '记账日历') +
    '</div><div style="margin-top:9px"><small>结余</small></div><div class="today">' +
    btn('date:' + today, amt(inc - out), 'total') +
    btn('mask', icon(mask ? 'hide' : 'eye', 17), 'mid eye', mask ? '显示金额' : '隐藏金额') +
    '</div><div class="flex balances"><span>总收入 ' +
    amt(inc) +
    '</span><span>总支出 ' +
    amt(out) +
    '</span></div></div>'
  let periods = homePeriods()
    .map(([a, b, t, key, c], i) => {
      let data = book.filter((x) => x.d >= a && x.d <= b)
      return btn(
        'period:' + i,
        badge(key, c, 18) +
          '<div class="grow">' +
          t +
          '<small>' +
          (i === 2 ? a.slice(0, 4) + '年' : md(a) + ' – ' + md(b)) +
          '</small></div><div class="end"><div><small>总收入</small><b>' +
          amt(sum(data, 1)) +
          '</b></div><div><small>总支出</small><b>' +
          amt(sum(data, 0)) +
          '</b></div></div>',
        'period flex',
      )
    })
    .join('')
  const monthRows = book.filter((x) => ym(x.d) === ym(today)),
    groups = rpGroup(monthRows, 0),
    total = sum(monthRows, 0)
  let ranks = groups
    .slice(0, 4)
    .map((g) =>
      btn(
        'category:' + g.c,
        mark(g.rows[0].c) +
          '<span>' +
          esc(g.c) +
          '</span><div class="progress"><span style="background:#e89aae;width:' +
          Math.min(100, total > 0 ? Math.max(0, (g.n * 100) / total) : 0) +
          '%"></span></div><b>' +
          amt(g.n) +
          '</b>',
        'flex wide rankline',
      ),
    )
    .join('')
  return (
    '<div class="front">' +
    links +
    cover +
    '<section class="periods">' +
    periods +
    '</section>' +
    (mask
      ? '<section class="trend">' +
        btn('mask', '已隐藏金额，点击显示收支图表', 'act secondary wide') +
        '</section>'
      : '<section class="trend" id="trend">' +
        trend() +
        '</section><section class="ranks"><div class="title"><h2>本月分类支出排行</h2>' +
        more('go:报表', '全部') +
        '</div>' +
        (ranks || empty()) +
        '</section>') +
    '<p class="demo-label">' +
    esc(
      onlineMode
        ? people[active] + ' · ' + (unavailable ? '同步暂停，请检查网络' : '已连接共享账本')
        : localError ||
            (remembered
              ? '本机试用 · 试记已保存在当前浏览器，不含图片'
              : '演示账本 · 刷新后还原，可在设置开启本机保存'),
    ) +
    '</p>' +
    (!onlineMode ? demoReturn() : '') +
    '</div>'
  )
}
function calendar() {
  const start = month + '-01',
    days = nDays(month)
  if (ym(calDate) !== month) calDate = month === ym(today) ? today : start
  const data = monthly(),
    a = data.filter((x) => x.d === calDate)
  const grid = Array.from({ length: days }, (_, i) => {
    let d = month + '-' + two(i + 1),
      arr = data.filter((x) => x.d === d),
      out = sum(arr, 0),
      inc = sum(arr, 1)
    return btn(
      'pickday:' + d,
      '<b>' +
        (d === today ? '今' : i + 1) +
        '</b>' +
        (out ? '<span class="trout">' + money(out) + '</span>' : '') +
        (inc ? '<span class="trin">' + money(inc) + '</span>' : '') +
        (!out && !inc && arr.length ? '<span>转账</span>' : ''),
      'day' + (out ? ' neg' : inc ? ' pos' : '') + (calDate === d ? ' focus' : ''),
      md(d) + ' ' + arr.length + ' 笔',
    )
  }).join('')
  $('nav').innerHTML = btn('new', icon('plus', 27), 'trfloat', '记一笔')
  return (
    '<div class="calTop">' +
    months() +
    '<div class="week calHead">' +
    [...weekNames].map((w) => '<span>' + w + '</span>').join('') +
    '</div><div class="week calDays">' +
    '<div></div>'.repeat(dow(start)) +
    grid +
    '</div></div><section class="calRows"><h3>' +
    md(calDate) +
    '　周' +
    weekNames[dow(calDate)] +
    '　' +
    a.length +
    ' 笔</h3>' +
    (a.length ? items(a) : empty('暂无流水，点击右下角添加')) +
    '</section>'
  )
}
function ledgerMenu() {
  saveLedger()
  return (
    '<section class="desk-list"><div class="title"><h2>最近使用</h2><small>全部账本 · ' +
    allBooks.length +
    '</small></div>' +
    allBooks
      .map((b, i) =>
        btn(
          'ledger:' + i,
          badge('book', i ? 4 : 0, 22) +
            '<span class="grow"><b>' +
            esc(b.bookName) +
            '</b><small>' +
            b.people.length +
            ' 人 · ' +
            b.book.length +
            ' 笔</small></span>' +
            (currentBook === i ? '<span class="active">当前</span>' : '') +
            icon('right', 16),
          'row',
        ),
      )
      .join('') +
    btn('create:账本', icon('plus', 18) + ' 新建账本', 'act wide') +
    (onlineMode ? btn('joinBook', icon('members', 18) + ' 使用邀请码加入', 'act secondary wide') : '') +
    '</section><p class="hint">各账本的流水、成员和预算独立。' +
    (onlineMode ? '' : '如需保留试记，请在设置中开启本机保存。') +
    '</p>' +
    (onlineMode ? '' : demoReturn())
  )
}
function tags() {
  let m = view === '商家',
    tags = m ? merchants : projects,
    k = m ? 'm' : 'j'
  return (
    '<section class="desk-list"><div class="title"><h2>' +
    view +
    '统计</h2><small>本月支出 / 收入</small></div>' +
    tags
      .map((s, i) => {
        let a = book.filter((x) => ym(x.d) === ym(today) && (x[k] || 0) === i)
        return btn(
          'showTag:' + i,
          badge(m ? 'bag' : 'book', i % 7) +
            '<span class="grow"><b>' +
            esc(s) +
            '</b><small>' +
            a.length +
            ' 笔</small></span><div class="end"><div class="trout">' +
            money(sum(a, 0)) +
            '</div><div class="trin">' +
            money(sum(a, 1)) +
            '</div></div>' +
            icon('right', 15),
          'row',
        )
      })
      .join('') +
    btn('create:' + view, icon('plus', 18) + ' 新建' + view, 'act wide') +
    '</section>'
  )
}
function guide() {
  if (onlineMode)
    return '<section class="guide"><h3>如何共用账本？</h3><p>管理员在「成员」中选择角色并生成一次性邀请码。新用户从登录页注册加入。已有账号点首页左上角账本名称，使用邀请码加入。</p><h3>谁能修改流水？</h3><p>大家都能查看账本。成员只能新增和修改自己的流水，管理员和财务可维护全部流水，合伙人只读。点成员姓名可以查看其当月流水。</p><h3>如何改账和退款？</h3><p>点开流水，选择编辑、退款或删除。退款会冲减支出。管理员可以在回收站恢复误删流水，在「封账」中保护已结算的记录。</p><h3>账本如何同步？</h3><p>保存成功后才会更新余额。其他设备通常几秒后看到变化。编辑时暂停自动刷新，有冲突时请核对最新数据后重新提交。</p><h3>如何导出？</h3><p>管理员和财务可从「数据导出」筛选并导出流水或分类报表。CSV 为明文，请保管好文件。</p></section>'
  return '<section class="guide"><h3>如何切换账本？</h3><p>轻点首页左上角账本名称，切换或创建演示账本。首页的数字会随记账更新。</p><h3>如何记一笔？</h3><p>底部加号打开记账页，选择分类、账户、日期和成员。键盘支持加减。转账只改变两个账户的余额。</p><h3>如何退货或改账？</h3><p>在流水中左滑或点开一笔支出，可复制、编辑、退款或删除。退款冲减支出。删除后可在设置的流水回收站恢复。</p><h3>如何查看成员流水？</h3><p>点成员姓名，查看该成员的流水或切换记账人。所有身份及权限均在本地演示。</p><h3>结算后如何避免改账？</h3><p>管理员在设置里打开封账，选择日期、账户、成员、商家或项目，解封后才能改动对应流水。</p><h3>如何导出？</h3><p>从首页或设置进入数据导出，按需选择周期、分类、成员等条件。流水明细和分类报表均可导出 CSV。</p><h3>演示数据保留多久？</h3><p>默认刷新后还原。可在设置中开启本机保存，图片只在当前页面有效。数据未加密，请用虚构信息试记。</p></section>'
}
function homeAction(k, v, i) {
  switch (k) {
    case 'period': {
      let [from, to] = homePeriods()[i]
      flow({ from, to }, ym(today))
      return true
    }
    case 'pickday':
      calDate = v
      paint()
      return true
    case 'ledger':
      selectLedger(i)
      screen('首页', false)
      return true
    case 'create':
      show(
        sheetTitle('新建' + v) +
          '<input id="newName" maxlength="14" placeholder="请输入' +
          v +
          '名称">' +
          btn('make:' + v, '确定', 'act wide'),
      )
      $('newName').focus()
      return true
    case 'make': {
      let s = $('newName').value.trim(),
        arr = v === '商家' ? merchants : projects
      if (!/^[A-Za-z0-9\u4e00-\u9fff·（）() _-]{1,14}$/.test(s)) return toast('请输入 1 到 14 位名称')
      if ((v === '账本' ? allBooks.map((b) => b.bookName) : arr).includes(s)) return toast('名称已存在')
      if (onlineMode)
        return submitChange(
          v === '账本'
            ? { type: 'create', name: s }
            : { type: 'tag', kind: v === '商家' ? 'm' : 'j', name: s },
          '已新建' + v,
        )
      if (v === '账本') {
        allBooks.push(newLedger(s))
        selectLedger(allBooks.length - 1)
        screen('首页', false)
      } else {
        arr.push(s)
        logOp('新建' + v + ' ' + s)
        closeSheet()
        paint()
      }
      return true
    }
    case 'showTag':
      flow({ [view === '商家' ? 'm' : 'j']: i }, ym(today))
      return true
    default:
      return false
  }
}
