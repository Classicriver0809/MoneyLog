// Shared by the server and local previews. The server always validates writes against its own ledger.
const LedgerCore = ((ProfitCore, profitMonth) => {
  'use strict'
  // The store fills people/roles from the ledger's membership rows. Their indices
  // are stable, including after a member leaves. Clients never send those arrays.
  const categories = [
    [
      '进货支出',
      '运费',
      '包装材料',
      '房租',
      '餐饮',
      '水电费',
      '出行交通',
      '办公用品',
      '广告推广',
      '员工工资',
      '设备采购',
      '其他支出',
    ],
    ['主营业务收入', '服务收入', '其他收入'],
    ['转账'],
  ]
  const accountCount = 4
  const hasOwn = (object, key) => Object.prototype.hasOwnProperty.call(object, key)
  const maxCents = 99_999_999_999
  const index = (value, length) => Number.isInteger(value) && value >= 0 && value < length
  const monthPattern = /^(?:19|20|21)\d{2}-(?:0[1-9]|1[0-2])$/

  function check(condition, message, status = 422) {
    if (!condition) throw Object.assign(new Error(message), { status })
  }

  function fields(value, required, optional = []) {
    check(
      value &&
        typeof value === 'object' &&
        !Array.isArray(value) &&
        Object.getPrototypeOf(value) === Object.prototype,
      '请提交有效的数据对象',
      400,
    )
    check(
      required.every((k) => hasOwn(value, k)) &&
        Object.keys(value).every((k) => required.includes(k) || optional.includes(k)),
      '数据字段不正确',
      400,
    )
  }

  function label(value) {
    check(
      typeof value === 'string' && /^[A-Za-z0-9\u4e00-\u9fff·（）() _-]{1,14}$/.test(value.trim()),
      '名称须为 1 至 14 个汉字、字母、数字或常用符号',
    )
    return value.trim()
  }

  function day(value) {
    check(
      typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) && monthPattern.test(value.slice(0, 7)),
      '请选择有效的日期',
    )
    const d = new Date(value + 'T00:00:00Z')
    check(Number.isFinite(d.getTime()) && d.toISOString().slice(0, 10) === value, '请选择有效的日期')
  }

  function positiveCents(value) {
    check(Number.isSafeInteger(value) && value > 0 && value <= maxCents, '金额须为正数，最多保留两位小数')
  }

  function dimensions(ledger, value) {
    const limits = {
      a: accountCount,
      p: ledger.people.length,
      m: ledger.merchants.length,
      j: ledger.projects.length,
    }
    for (const [key, size] of Object.entries(limits)) {
      if (hasOwn(value, key)) check(index(value[key], size), '请选择有效的账户、成员、商家或项目')
    }
  }

  function createLedger(name) {
    return {
      bookName: label(name),
      people: [],
      roles: [],
      book: [],
      trash: [],
      logs: [],
      merchants: ['未指定'],
      projects: ['未指定'],
      simpleMode: false,
      closings: [],
      budgets: {},
      profitShares: [],
      serial: 0,
    }
  }

  function requireOpen(ledger, entry) {
    const locked = ledger.closings.some(
      (lock) =>
        lock.from <= entry.d &&
        entry.d <= lock.to &&
        (lock.a == null || lock.a === entry.a || (entry.t === 2 && lock.a === entry.b)) &&
        ['m', 'p', 'j'].every((k) => lock[k] == null || lock[k] === entry[k]),
    )
    check(!locked, '流水在封账范围内，请先由管理员解封', 409)
  }

  function findEntry(list, id) {
    check(Number.isSafeInteger(id) && id > 0, '流水编号无效')
    const i = list.findIndex((entry) => entry.id === id)
    check(i !== -1, '流水已变化，请刷新后重试', 409)
    return i
  }

  function canManage(ledger, active, entry) {
    check(ledger.roles[active] !== '成员' || active === entry.p, '成员只能操作自己的流水', 403)
  }

  function requireUnlinked(ledger, entry) {
    check(!ledger.book.some((x) => x.refId === entry.id), '请先处理关联退款', 409)
  }

  function verifyRefund(ledger, active, entry) {
    const source = ledger.book[findEntry(ledger.book, entry.refId)]
    canManage(ledger, active, source)
    check(
      source.t === 0 && source.n > 0 && entry.t === 0 && entry.c === source.c && entry.n < 0,
      '退款须关联同一分类的原支出',
    )
    // Recompute on edit and on recovery from trash. Only live refunds count.
    const remaining = ledger.book.reduce(
      (left, x) => (x.refId === source.id && x.id !== entry.id ? left + x.n : left),
      source.n,
    )
    check(remaining + entry.n >= 0, '退款金额超过原支出可退金额', 409)
  }

  function describe(x) {
    return '#' + x.id + ' ' + (x.refId ? '退款 · ' : '') + x.c + ' ' + (x.n / 100).toFixed(2) + ' 元'
  }

  function saveEntry(ledger, active, raw) {
    fields(raw, ['d', 't', 'c', 'n', 'a', 'p'], ['id', 'time', 'b', 'note', 'm', 'j', 'refId'])
    const editing = hasOwn(raw, 'id')
    const i = editing ? findEntry(ledger.book, raw.id) : -1
    const original = ledger.book[i]
    if (editing) {
      canManage(ledger, active, original)
      requireOpen(ledger, original)
      requireUnlinked(ledger, original)
      check(original.refId === raw.refId, '不能更改退款关联')
    }
    check(raw.p === (editing ? original.p : active), '不能代他人记账或更换记账人', 403)
    const x = { m: 0, j: 0, note: '', ...raw }
    day(x.d)
    dimensions(ledger, x)
    check(index(x.t, categories.length) && categories[x.t].includes(x.c), '流水类型与分类不匹配')
    check(typeof x.note === 'string' && x.note.length <= 120 && !x.note.includes('\0'), '备注最多 120 个字符')
    if (x.t !== 2 && !hasOwn(x, 'b')) x.b = x.a === 0 ? 1 : 0
    check(index(x.b, accountCount), '请选择有效的转入账户')
    if (x.t === 2) {
      check(x.a !== x.b, '转出和转入账户需不同')
      check(!ledger.simpleMode || original?.t === 2, '请在标准模式下记转账')
    }
    if (hasOwn(x, 'time')) {
      check(typeof x.time === 'string' && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(x.time), '记账时间无效')
    }
    x.time ??= original?.time ?? new Date().toTimeString().slice(0, 5)
    requireOpen(ledger, x)
    if (hasOwn(x, 'refId')) {
      check(Number.isSafeInteger(x.n) && x.n < 0 && x.n >= -maxCents, '退款金额无效')
      verifyRefund(ledger, active, x)
    } else positiveCents(x.n)

    if (editing) ledger.book[i] = x
    else {
      x.id = ++ledger.serial
      ledger.book.push(x)
    }
    return (editing ? '修改流水 ' : '新增流水 ') + describe(x)
  }

  function adminOperation(ledger, activeIndex, op) {
    switch (op.type) {
      case 'restore': {
        fields(op, ['type', 'id'])
        const i = findEntry(ledger.trash, op.id)
        const x = ledger.trash[i]
        requireOpen(ledger, x)
        if (x.refId) verifyRefund(ledger, activeIndex, x)
        ledger.trash.splice(i, 1)
        ledger.book.push(x)
        return '恢复流水 ' + describe(x)
      }
      case 'seal': {
        fields(op, ['type', 'lock'])
        fields(op.lock, ['title', 'from', 'to'], ['a', 'm', 'p', 'j'])
        const lock = { ...op.lock }
        day(lock.from)
        day(lock.to)
        check(lock.from <= lock.to, '截止日期不能早于开始日期')
        dimensions(ledger, lock)
        check(
          typeof lock.title === 'string' &&
            lock.title.trim() &&
            lock.title.length <= 22 &&
            !/[\u0000-\u001f]/.test(lock.title),
          '封账标题须为 1 至 22 个字符',
        )
        lock.title = lock.title.trim()
        ledger.closings.push(lock)
        return '封账 ' + lock.title + '（' + lock.from + ' 至 ' + lock.to + '）'
      }
      case 'unseal': {
        fields(op, ['type', 'index'])
        check(index(op.index, ledger.closings.length), '封账记录已变化，请刷新后重试', 409)
        const [lock] = ledger.closings.splice(op.index, 1)
        return '解封 ' + lock.title + '（' + lock.from + ' 至 ' + lock.to + '）'
      }
      case 'mode':
        fields(op, ['type', 'value'])
        check(typeof op.value === 'boolean', '请选择有效的记账模式')
        ledger.simpleMode = op.value
        return '切换至' + (op.value ? '简单' : '标准') + '模式'
      case 'budget':
        fields(op, ['type', 'month', 'kind', 'n'])
        check(
          typeof op.month === 'string' && monthPattern.test(op.month) && index(op.kind, 2),
          '预算月份或类型无效',
        )
        positiveCents(op.n)
        ledger.budgets[op.month + '|' + op.kind] = op.n
        return '设置 ' + op.month + (op.kind ? ' 收入目标 ' : ' 支出预算 ') + (op.n / 100).toFixed(2) + ' 元'
      case 'rename':
        fields(op, ['type', 'name'])
        ledger.bookName = label(op.name)
        return '账本更名为 ' + ledger.bookName
      case 'tag': {
        fields(op, ['type', 'kind', 'name'])
        check(op.kind === 'm' || op.kind === 'j', '标签类型无效')
        const list = op.kind === 'm' ? ledger.merchants : ledger.projects
        const name = label(op.name)
        check(!list.includes(name), '名称已存在', 409)
        list.push(name)
        return '新增' + (op.kind === 'm' ? '商家 ' : '项目 ') + name
      }
      default:
        check(false, '不支持的账本操作', 400)
    }
  }

  function manualProfitRow(row, partner = false) {
    fields(row, partner ? ['name', 'income', 'expense', 'ratio'] : ['name', 'income', 'expense'])
    check(
      typeof row.name === 'string' && row.name.length <= 32 && !/[\u0000-\u001f]/.test(row.name),
      '分成名称最多 32 个字符',
    )
    for (const amount of [row.income, row.expense])
      check(Number.isSafeInteger(amount) && amount >= 0 && amount < 1e14, '分成金额无效')
    return { ...row, name: row.name.trim() }
  }

  function shareProfit(ledger, active, op) {
    const { period, mode, rounding } = op
    check(typeof period === 'string' && monthPattern.test(period), '分成月份无效')
    const shares = (ledger.profitShares ?? []).filter((s) => s.period !== period)
    if (op.type === 'unshareProfit') {
      fields(op, ['type', 'period'])
      check(shares.length < (ledger.profitShares?.length ?? 0), '该月分成已撤回', 409)
      ledger.profitShares = shares
      return '撤回 ' + period + ' 利润分成'
    }

    fields(op, ['type', 'period', 'mode', 'rounding', 'projects', 'partners'])
    check(mode === 'ledger' || mode === 'manual', '分成来源无效')
    check(rounding === 'remainder' || rounding === 'last', '尾差处理方式无效')
    check(Array.isArray(op.projects) && Array.isArray(op.partners) && op.partners.length, '分成明细无效')
    const projects = op.projects.map((row) => manualProfitRow(row))
    // Rebuild all ledger amounts from the version checked by the store. Member
    // order is significant for rounding, even when two members have equal weights.
    let partners
    if (mode === 'ledger') {
      const monthly = profitMonth(ledger, period)
      check(monthly.partners.length === op.partners.length, '分成成员已变化，请刷新后重试', 409)
      partners = monthly.partners.map((member, i) => {
        const row = op.partners[i]
        fields(row, ['member', 'ratio'])
        check(member.member === row.member, '分成成员已变化，请刷新后重试', 409)
        return { ...member, ratio: row.ratio }
      })
    } else partners = op.partners.map((row) => manualProfitRow(row, true))
    check(partners.every((p) => Number.isFinite(p.ratio)), '分成份额无效')
    try {
      const result = ProfitCore.calculate(projects, partners, rounding)
      check(result.ratioTotal > 0, '请至少为一人填写正数份额')
    } catch (err) {
      if (err instanceof RangeError) check(false, err.message)
      throw err
    }
    const share = { period, mode, rounding, projects, partners, author: ledger.people[active], at: Date.now() }
    ledger.profitShares = [share, ...shares]
    return '分享 ' + period + ' 利润分成'
  }

  // The caller authenticates the actor and serializes writes. Every rejected
  // operation leaves the ledger untouched, including its serial counter and log.
  function applyOperation(ledger, activeIndex, op) {
    const role = ledger.roles[activeIndex]
    check(
      index(activeIndex, ledger.people.length) && ['管理员', '成员', '财务'].includes(role),
      '当前身份不能修改账本',
      403,
    )
    check(op && typeof op.type === 'string', '缺少操作类型', 400)
    let summary
    if (op.type === 'save') {
      fields(op, ['type', 'entry'])
      summary = saveEntry(ledger, activeIndex, op.entry)
    } else if (op.type === 'remove') {
      fields(op, ['type', 'id'])
      const i = findEntry(ledger.book, op.id)
      const x = ledger.book[i]
      canManage(ledger, activeIndex, x)
      requireOpen(ledger, x)
      requireUnlinked(ledger, x)
      ledger.book.splice(i, 1)
      ledger.trash.push(x)
      summary = '删除流水 ' + describe(x)
    } else if (op.type === 'shareProfit' || op.type === 'unshareProfit') {
      check(role === '管理员' || role === '财务', '仅管理员和财务可以分享或撤回分成', 403)
      summary = shareProfit(ledger, activeIndex, op)
    } else {
      check(role === '管理员', '此操作仅限管理员', 403)
      summary = adminOperation(ledger, activeIndex, op)
    }
    ledger.logs.unshift(new Date().toISOString() + ' · ' + ledger.people[activeIndex] + ' · ' + summary)
  }

  return { createLedger, applyOperation }
})(
  typeof module !== 'undefined' && module.exports ? require('./profit-core.js') : ProfitCore,
  typeof module !== 'undefined' && module.exports ? require('./profit-month.js') : profitMonth,
)

if (typeof module !== 'undefined' && module.exports) module.exports = LedgerCore
