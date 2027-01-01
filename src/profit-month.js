// Read the confirmed ledger, not the current screen's pending edits. A project
// is a tag on the same entry, so each amount belongs to its recorder only.
function profitMonth(ledger, period) {
  if (typeof period !== 'string' || !/^(?:19|20|21)\d{2}-(?:0[1-9]|1[0-2])$/.test(period))
    throw Error('请选择有效月份')
  const { people, enabled, book } = ledger
  if (
    !Array.isArray(people) || !people.length || !Array.isArray(book) ||
    (enabled !== undefined && (!Array.isArray(enabled) || enabled.length !== people.length))
  ) throw Error('账本数据不完整，请刷新后重试')

  const rows = people.map((name, member) => {
    if (typeof name !== 'string' || (enabled && typeof enabled[member] !== 'boolean'))
      throw Error('账本成员信息不完整，请刷新后重试')
    return { name, income: 0, expense: 0, ratio: enabled?.[member] === false ? 0 : 1, count: 0, member }
  })
  const lastDay = new Date(+period.slice(0, 4), +period.slice(-2), 0).getDate()
  let count = 0
  for (const { d, t, n, p } of book) {
    if (t === 2) continue
    if (typeof d !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(d)) throw Error('流水日期无效')
    if (d.slice(0, 7) !== period) continue
    if (+d.slice(-2) < 1 || +d.slice(-2) > lastDay) throw Error('流水日期无效')
    if (!Number.isInteger(p) || !rows[p]) throw Error('有流水无法匹配账本成员')
    if (t !== 0 && t !== 1) throw Error('流水类型无效')
    const row = rows[p], field = t === 1 ? 'income' : 'expense'
    if (!Number.isSafeInteger(n) || (t === 1 && n < 0) || !Number.isSafeInteger(row[field] + n))
      throw Error('流水金额无效或超出计算范围')
    row[field] += n
    row.count++
    count++
  }
  // Filter after grouping so inactive members never shift later member indices.
  return { partners: rows.filter((row) => row.ratio || row.count), count }
}

if (typeof module !== 'undefined' && module.exports) module.exports = profitMonth
