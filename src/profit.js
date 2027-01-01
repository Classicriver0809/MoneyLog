const profitSharing = (() => {
  // Drafts never enter the shared ledger or its ten-day offline cache.
  const drafts = new Map()
  const identity = (ledger, i) => ledger.id ?? i
  const selection = () => allBooks.findIndex((b, i) => identity(b, i) === selected)
  let selected, period, mode, current

  function start() {
    if (!onlineMode) saveLedger()
    selected = identity(allBooks[currentBook], currentBook)
    period = month
    mode = 'ledger'
    current = null
  }
  function reset() {
    drafts.clear()
    current = selected = null
  }
  function prune() {
    const allowed = new Set(allBooks.map(identity))
    for (const id of drafts.keys()) if (!allowed.has(id)) drafts.delete(id)
    if (!allowed.has(selected)) current = null
  }

  const blank = () => ({ name: '', income: '', expense: '' })
  const partner = () => ({ ...blank(), ratio: '1' })
  function load(ledger) {
    const manual = mode === 'manual'
    if (!drafts.has(selected)) drafts.set(selected, new Map())
    const saved = drafts.get(selected)
    const key = period + mode
    if (!saved.has(key)) saved.set(key, {
      projects: manual ? [blank()] : [],
      partners: manual ? [partner(), partner(), partner()] : [],
      ratios: new Map(),
      rounding: 'remainder',
    })
    const draft = saved.get(key)
    if (manual) return { draft, partners: draft.partners }
    const { partners, count } = profitMonth(ledger, period)
    for (const p of partners) {
      const prior = draft.ratios.get(p.member)
      if (prior && prior.enabled === ledger.enabled?.[p.member]) p.ratio = prior.value
    }
    return { draft, partners, count }
  }

  function fen(value) {
    const text = value.trim() || '0'
    if (!/^(?:\d{1,12}(?:\.\d{0,2})?|\.\d{1,2})$/.test(text))
      throw Error('请填写非负金额，整数最多 12 位，小数最多 2 位')
    const [integer, fraction = ''] = text.split('.')
    return Number(integer + fraction.padEnd(2, '0'))
  }
  function parseRow(row) {
    return { ...row, income: fen(row.income), expense: fen(row.expense) }
  }
  function calculate() {
    const { draft, partners } = current
    return ProfitCore.calculate(draft.projects.map(parseRow),
      mode === 'ledger' ? partners : partners.map(parseRow), draft.rounding)
  }

  function controls(index) {
    return `<div class="ps-controls">
      <div class="ps-source">
        <label>${icon('book', 17)}
          <select id="ps-book" aria-label="选择账本">${options(allBooks.map((b) => esc(b.bookName)), index)}</select>
          ${icon('down', 15)}</label>
        <div>${btn('ps-step:-1', icon('back', 16), 'icon', '上个月')}
          <label class="ps-period">${monthText(period)}
            <input id="ps-month" aria-label="选择月份" type="month" min="1900-01" max="2199-12" value="${period}">
          </label>${btn('ps-step:1', icon('right', 16), 'icon', '下个月')}</div>
      </div>
      <div class="tabs">${btn('ps-mode:ledger', '账本汇总', mode === 'ledger' ? 'sel' : '')}
        ${btn('ps-mode:manual', '手动录入', mode === 'manual' ? 'sel' : '')}</div>
    </div>`
  }

  const fieldNames = { income: '收入', expense: '支出', ratio: '份额', name: '名称' }
  function input(row, key, label) {
    const name = key === 'name'
    return `<input data-field="${key}" value="${esc(row[key])}" autocomplete="off"
      aria-label="${esc(label + fieldNames[key])}" placeholder="${name ? esc(label) : '0'}"
      ${name ? 'maxlength="32"' : 'inputmode="decimal" maxlength="18"'}>`
  }
  function editor(row, i, group, count, net) {
    const isPartner = group === 'partner'
    const label = (isPartner ? '参与人' : '项目') + ' ' + (i + 1)
    const canDelete = !isPartner || count > 1
    const fields = isPartner ? ['income', 'expense', 'ratio'] : ['income', 'expense']
    return `<div class="ps-${group} ps-editor" data-index="${i}">
      <div class="flex">${input(row, 'name', label)}
      ${isPartner ? '' : `<small class="ps-net">${net || ''}</small>`}
      ${canDelete ? btn('ps-del:' + group + '-' + i, icon('close', 16), 'icon', '移除' + label) : ''}</div>
      <div class="ps-fields">${fields.map((key) =>
        `<label>${fieldNames[key]}${input(row, key, label)}</label>`).join('')}</div></div>`
  }

  function memberRow(row, i, ledger) {
    return `<div class="ps-partner ps-grid" data-index="${i}">
      <div><b>${esc(row.name)}</b><small>${row.count} 笔${ledger.enabled?.[row.member] === false ? ' · 已停用' : ''}</small></div>
      <span>${money(row.income)}</span><span>${money(row.expense)}</span>
      ${input(row, 'ratio', row.name)}</div>`
  }

  function inputs(ledger, nets) {
    const { draft, partners, count } = current
    const manual = mode === 'manual'
    const add = (group, label) => btn('ps-add:' + group, icon('plus', 15) + label, 'ps-link')
    const members = `<section>
      <div class="between"><h3>${manual ? '参与人' : '成员收支'}</h3>
        ${manual ? add('partner', '添加参与人') : `<small>${partners.length} 人 · ${count} 笔</small>`}</div>
      ${manual ? '' : '<div class="ps-grid ps-label"><span>成员</span><span>收入</span><span>支出</span><span>份额</span></div>'}
      ${partners.map((p, i) => manual ? editor(p, i, 'partner', partners.length) : memberRow(p, i, ledger)).join('')}
      ${manual ? '' : `<p class="ps-note">${count ? '退款冲减支出，转账不计入收支。' : '当月暂无已确认的收支流水。'}</p>`}
    </section>`
    const projects = `<section>
      <div class="between"><h3>${manual ? '项目收支' : '账外共同项目'}</h3>${add('project', '添加项目')}</div>
      ${manual ? '' : '<p class="ps-note">只计账本以外的收支，避免重复计算。</p>'}
      ${draft.projects.map((p, i) => editor(p, i, 'project', draft.projects.length, nets[i])).join('')}
    </section>`
    return manual ? projects + members : members + projects
  }

  function total(result) {
    const { totalIncome, totalExpense, balance, distributionRows } = result
    const ratios = distributionRows.map((p) => p.ratio).join(' : ')
    return `<div class="between"><span>${balance < 0 ? '资金缺口' : '可分配利润'}（元）</span>
        <span class="ps-ratios">${ratios}</span></div>
      <strong class="${balance < 0 ? 'ps-pay' : ''}">${money(Math.abs(balance))}</strong>
      <div class="ps-totals"><span>收入合计 <b>${money(totalIncome)}</b></span>
        <span>支出合计 <b>${money(totalExpense)}</b></span></div>`
  }

  const errorBox = (message) => `<p class="ps-error" role="alert">${esc(message)}</p>`
  function results(r, open) {
    if (!r.ratioTotal) return errorBox('份额合计为 0，请至少为一人填写正数。')
    const loss = r.balance < 0
    const label = loss ? '亏损承担' : '利润分成'
    const rows = r.distributionRows.map((p) => {
      const sign = p.result > 0 ? '应收' : p.result < 0 ? '应缴' : '已平衡'
      const percent = (p.ratio * 100 / r.ratioTotal).toFixed(2).replace(/\.?0+$/, '')
      const personal = p.personalDeficit ? '补回 ' + money(p.personalDeficit) :
        p.personalSurplus ? '已收净额 ' + money(p.personalSurplus) : '收支持平'
      return `<div class="ps-result">
        <div class="between"><b>${esc(p.displayName)} <small>${percent}%</small></b>
        <strong class="${p.result < 0 ? 'ps-pay' : p.result > 0 ? 'ps-get' : ''}">${sign} ${money(Math.abs(p.result))}</strong></div>
        <div class="between"><small>${personal}</small><span>${label} ${money(loss ? p.deficitShare : p.profitShare)}</span></div>
      </div>`
    }).join('')
    const line = (title, amount) => `<div class="between"><span>${title}</span><b>${money(amount)}</b></div>`
    return `<section><h3>资金结算</h3>${rows}
      <details ${open ? 'open' : ''}><summary>计算过程</summary>
        ${line('项目净额', r.projectBalance)}
        ${line('加 · 个人盈余上缴', r.personalSurplus)}
        ${line('减 · 个人垫付补回', r.personalDeficit)}
        ${line('合计盈亏', r.balance)}
        ${line(label + '合计', loss ? r.deficit : r.profit)}
        ${line('应收减应缴', r.projectBalance)}
        <p class="ps-note">净结算 = 补回垫付 + 利润分成 − 已收净额 − 亏损承担</p>
      </details></section>`
  }

  function canExport(ledger) {
    return ['管理员', '财务'].includes(ledger.roles[ledger.active]) && ledger.enabled?.[ledger.active] !== false
  }
  function renderResult(open = false) {
    try {
      const r = calculate()
      const nets = r.projectRows.map(({ balance }) =>
        (balance < 0 ? '亏损 ' : balance > 0 ? '盈利 ' : '持平 ') + money(Math.abs(balance)))
      return { summary: total(r), output: results(r, open), nets, valid: r.ratioTotal > 0 }
    } catch (err) {
      return { summary: errorBox(err.message), output: errorBox(err.message), nets: [], valid: false }
    }
  }


  function shared(ledger) {
    return ledger.profitShares?.find((s) => s.period === period)
  }

  function hasPending(ledger) {
    return mode === 'ledger' && onlineMode && outbox.some(({ body, previous }) =>
      body.id === ledger.id && (previous || body.op.entry) && ym((previous || body.op.entry).d) === period)
  }

  function sharedView(ledger, s) {
    const r = ProfitCore.calculate(s.projects, s.partners, s.rounding)
    const rows = [...r.projectRows, ...r.distributionRows]
    const detail = rows.map((p) => `<div class="ps-breakdown"><span>${esc(p.displayName)}</span>
        <span>${money(p.income)}</span><span>${money(p.expense)}</span></div>`).join('')
    const line = `${esc(s.author)} · ${new Date(s.at).toLocaleString('zh-CN', { hour12: false })}`
    show(`<div class="ps ps-shared">${sheetTitle(monthText(period) + '结算单')}
      <b>${esc(ledger.bookName)}</b> · ${s.mode === 'ledger' ? '账本汇总' : '手动录入'}
      <p class="ps-note">${line}</p>
      <div class="ps-summary">${total(r)}</div>${results(r, false)}
      <details><summary>收支明细 · ${s.rounding === 'last' ? '末人补差' : '最大余数法'}</summary>
        <div class="ps-breakdown"><b>项目及成员</b><b>收入</b><b>支出</b></div>${detail}</details>
      ${canExport(ledger) ? btn('ps-revoke', '撤回分享', 'ps-link') : ''}</div>`)
  }

  function shareAction(k, ledger) {
    const prior = shared(ledger)
    if (k === 'ps-shared') return prior && sharedView(ledger, prior)
    if (!onlineMode || !canExport(ledger)) return toast('仅所选账本的管理员和财务可分享')
    if (k === 'ps-revoke') return ask('撤回这份结算单？',
      '撤回后账本成员将无法再查看这份结算单。原始流水不受影响。', 'ps-unshare')
    if (k === 'ps-unshare')
      return sendChange({ type: 'unshareProfit', period }, '已撤回分享', selection())
    if (hasPending(ledger)) return toast('有流水尚未确认，暂时无法分享')
    if (k === 'ps-share' && prior)
      return ask('更新已分享的结算单？', '同账本成员将看到这次试算的结果，原结算单将被替换。', 'ps-replace')
    const result = calculate()
    if (!result.ratioTotal) return toast('请填写有效份额')
    const op = {
      type: 'shareProfit', period, mode, rounding: current.draft.rounding,
      projects: result.projectRows.map(({ name, income, expense }) => ({ name, income, expense })),
      partners: result.distributionRows.map(({ name, income, expense, member, ratio }) =>
        mode === 'ledger' ? { member, ratio } : { name, income, expense, ratio }),
    }
    return sendChange(op, '已分享给所选账本的成员', selection())
  }

  function tools(ledger, valid) {
    const last = current.draft.rounding === 'last'
    const exports = valid && canExport(ledger)
      ? btn('ps-export', icon('export', 16) + '导出 CSV', 'ps-link') +
        (isMobile ? '' : btn('ps-print', '打印', 'ps-link'))
      : ''
    const share = onlineMode && valid && canExport(ledger) && !hasPending(ledger)
      ? btn('ps-share', icon('members', 18) + (shared(ledger) ? '更新分享' : '分享给成员'), 'act wide ps-share')
      : ''
    return `${share}<label class="ps-round">尾差处理
        <select id="ps-rounding">
          <option value="remainder" ${last ? '' : 'selected'}>最大余数法 · 零份不分</option>
          <option value="last" ${last ? 'selected' : ''}>原工具 · 末人补差</option>
        </select></label>
      ${last ? '<p class="ps-note ps-error">末人承担全部尾差，零份也可能产生正负差额。</p>' : ''}
      <div class="ps-tools">${btn('ps-reset', '重置试算', 'ps-link')}${exports}</div>
      <p class="ps-note">试算不写入流水。未分享的内容仅在本次打开期间保留。</p>`
  }

  function page() {
    const index = selection()
    if (index < 0) return empty('已无法访问所选账本，请返回报表重新选择。')
    const ledger = allBooks[index]
    const header = controls(index)
    current = null
    try {
      current = load(ledger)
    } catch (err) {
      return `<div class="ps">${header}${errorBox(err.message)}</div>`
    }
    const { summary, output, nets, valid } = renderResult()
    const pending = hasPending(ledger)
    const record = shared(ledger)
    return `<div class="ps">${header}
      ${record ? btn('ps-shared', icon('list', 17) + '<span class="grow">' + esc(record.author) +
        ' 已分享</span>查看结算单' + icon('right', 16), 'ps-view') : ''}
      ${pending ? '<p class="ps-error">当月有流水待确认，暂时无法分享。</p>' : ''}
      <div class="ps-summary">${summary}</div>
      ${inputs(ledger, nets)}
      <div id="ps-output">${output}</div>
      <div id="ps-options">${tools(ledger, valid)}</div></div>`
  }

  // Replace only computed fields while typing, preserving the caret and IME.
  function update(ledger) {
    const { summary, output, nets, valid } = renderResult($('ps-output').querySelector('details')?.open)
    main.querySelector('.ps-summary').innerHTML = summary
    main.querySelectorAll('.ps-net').forEach((el, i) => { el.textContent = nets[i] || '' })
    $('ps-output').innerHTML = output
    $('ps-options').innerHTML = tools(ledger, valid)
  }

  document.addEventListener('input', ({ target }) => {
    if (view !== '利润分成' || !current || !target.dataset.field) return
    const el = target.closest('.ps [data-index]')
    if (!el) return
    const ledger = allBooks[selection()]
    const { draft, partners } = current
    const isProject = el.classList.contains('ps-project')
    const row = (isProject ? draft.projects : partners)[+el.dataset.index]
    const key = target.dataset.field
    if (!row || !Object.hasOwn(fieldNames, key)) return
    if (!isProject && mode === 'ledger') {
      if (key !== 'ratio') return
      draft.ratios.set(row.member, { value: target.value, enabled: ledger.enabled?.[row.member] })
    }
    row[key] = target.value
    update(ledger)
  })

  function changePeriod(next) {
    if (!/^(?:19|20|21)\d{2}-(?:0[1-9]|1[0-2])$/.test(next)) {
      $('ps-month').value = period
      return toast('请选择 1900 至 2199 年的月份')
    }
    period = next
    paint()
  }

  document.addEventListener('change', ({ target }) => {
    if (view !== '利润分成') return
    if (target.id === 'ps-month') return changePeriod(target.value)
    if (target.id === 'ps-book') {
      const i = +target.value
      selected = identity(allBooks[i], i)
      paint()
    } else if (target.id === 'ps-rounding' && current) {
      current.draft.rounding = target.value
      update(allBooks[selection()])
    }
  })


  function printSheet(ledger, r, rounding) {
    const cells = (values) => '<tr>' + values.map((v) => `<td>${esc(v)}</td>`).join('') + '</tr>'
    const table = (titles, rows) =>
      `<table><thead>${cells(titles)}</thead><tbody>${rows.map(cells).join('')}</tbody></table>`
    const print = document.createElement('article')
    print.id = 'ps-print'
    print.innerHTML = `<h1>${esc(ledger.bookName)} · ${monthText(period)}利润分成</h1>
      <p>${mode === 'manual' ? '手动录入' : '账本汇总'} · ${rounding === 'last' ? '末人补差' : '最大余数法'} · 金额单位为元</p>
      <p>收入 ${money(r.totalIncome)}　支出 ${money(r.totalExpense)}　净利润 ${money(r.balance)}</p>
      ${r.projectRows.length ? table(['共同项目', '收入', '支出', '净额'],
        r.projectRows.map((p) => [p.displayName, money(p.income), money(p.expense), money(p.balance)])) : ''}
      ${table(['参与人', '收入', '支出', '份额', '利润分成', '亏损承担', '净结算'],
        r.distributionRows.map((p) => [p.displayName, money(p.income), money(p.expense), p.ratio,
          money(p.profitShare), money(p.deficitShare), money(p.result)]))}
      <p>净结算正数应收，负数应缴。合计 ${money(r.projectBalance)} 元。</p>`
    document.body.append(print)
    try {
      window.print()
    } finally {
      print.remove()
    }
  }

  function action(k, v) {
    if (view !== '利润分成') return
    if (k === 'ps-step') {
      const d = new Date(period + '-01T12:00:00')
      d.setMonth(d.getMonth() + Number(v))
      return changePeriod(ym(date(d)))
    }
    if (k === 'ps-mode') {
      mode = v
      return paint()
    }
    const ledger = allBooks[selection()]
    if (!ledger || !current) return
    if (['ps-shared', 'ps-revoke', 'ps-unshare', 'ps-share', 'ps-replace'].includes(k))
      return shareAction(k, ledger)
    const { draft } = current
    switch (k) {
      case 'ps-add':
        if (v === 'project') draft.projects.push(blank())
        else if (mode === 'manual') draft.partners.push(partner())
        else return
        paint()
        main.querySelector('.ps-' + v + ':last-child input[data-field="name"]')?.focus()
        return
      case 'ps-del': {
        const [group, index] = v.split('-')
        const rows = group === 'project' ? draft.projects : draft.partners
        if (group === 'partner' && rows.length <= 1) return
        rows.splice(Number(index), 1)
        break
      }
      case 'ps-reset':
        return ask('重置本次试算？', '清除所选账本当月在当前模式下填写的内容，原流水不受影响。', 'ps-confirm')
      case 'ps-confirm':
        closeSheet()
        drafts.get(selected).delete(period + mode)
        break
      case 'ps-print':
      case 'ps-export': {
        if (!canExport(ledger)) return toast('仅所选账本的管理员和财务可以导出')
        const r = calculate()
        if (!r.ratioTotal) return toast('请填写有效份额')
        if (k === 'ps-print') return printSheet(ledger, r, draft.rounding)
        return rpProfitDownload(ledger, period, mode, draft.rounding, r)
      }
      default:
        return
    }
    paint()
  }

  function replaceId(from, to) {
    if (selected === from) selected = to
    if (drafts.has(from)) {
      drafts.set(to, drafts.get(from))
      drafts.delete(from)
    }
  }
  return { start, reset, prune, page, action, replaceId }
})()
