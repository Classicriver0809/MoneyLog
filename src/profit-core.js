// MoneyLog amounts are integer fen. Convert decimal weights to fixed units before splitting.
const ProfitCore = (() => {
  function checked(n) {
    if (!Number.isSafeInteger(n)) throw new RangeError('金额须为整数分，且不能超过安全范围')
    return n
  }

  function weight(value) {
    const text = String(value ?? '').trim() || '0'
    if (!/^(?:\d+(?:\.\d{0,4})?|\.\d{1,4})$/.test(text))
      throw new RangeError('分成比例须为非负数，最多四位小数')
    const [whole, decimals = ''] = text.split('.')
    const units = Number(whole + decimals.padEnd(4, '0'))
    if (!Number.isSafeInteger(units)) throw new RangeError('分成比例过大')
    return units
  }

  function allocate(total, weights, units, rounding) {
    if (!total || !units) return weights.map(() => 0)
    const divisor = BigInt(units)
    const products = weights.map((w) => BigInt(total) * BigInt(w))
    if (rounding === 'last') {
      // Original tool: round every share except the last, even if that leaves a negative cent.
      let left = BigInt(total)
      return products.map((product, i) => {
        const part = i === products.length - 1 ? left : (product + divisor / 2n) / divisor
        left -= part
        return Number(part)
      })
    }
    // Largest remainders receive one extra fen each, with original order breaking ties.
    const shares = products.map((product) => Number(product / divisor))
    const left = total - shares.reduce((sum, n) => sum + n, 0)
    const order = products.map((product, i) => ({ i, remainder: Number(product % divisor) }))
    order.sort((a, b) => b.remainder - a.remainder || a.i - b.i)
    for (let i = 0; i < left; i++) shares[order[i].i]++
    return shares
  }

  function row(item, fallback) {
    const income = checked(item.income === '' ? 0 : (item.income ?? 0))
    const expense = checked(item.expense === '' ? 0 : (item.expense ?? 0))
    if (income < 0) throw new RangeError('收入不能为负数')
    const displayName = String(item.name ?? '').trim() || fallback
    return { ...item, displayName, income, expense }
  }

  function sum(rows, key) {
    return rows.reduce((n, item) => checked(n + item[key]), 0)
  }

  function calculate(projects, partners, rounding = 'last') {
    if (rounding !== 'last' && rounding !== 'remainder') throw new RangeError('未知的尾差分配方式')
    const projectRows = projects.map((item, i) => {
      const project = row(item, '项目 ' + (i + 1))
      return { ...project, balance: checked(project.income - project.expense) }
    })
    const weights = partners.map((item) => weight(item.ratio))
    const units = weights.reduce((n, w) => n + w, 0)
    if (!Number.isSafeInteger(units)) throw new RangeError('分成比例合计过大')
    const partnerRows = partners.map((item, i) => {
      const partner = row(item, '参与人 ' + (i + 1))
      const personalBalance = checked(partner.income - partner.expense)
      return {
        ...partner,
        ratio: weights[i] / 10000,
        personalBalance,
        personalSurplus: Math.max(0, personalBalance),
        personalDeficit: Math.max(0, -personalBalance),
      }
    })
    const projectIncome = sum(projectRows, 'income')
    const projectExpense = sum(projectRows, 'expense')
    const projectBalance = checked(projectIncome - projectExpense)
    const partnerIncome = sum(partnerRows, 'income')
    const partnerExpense = sum(partnerRows, 'expense')
    const personalSurplus = sum(partnerRows, 'personalSurplus')
    const personalDeficit = sum(partnerRows, 'personalDeficit')
    const totalIncome = checked(projectIncome + partnerIncome)
    const totalExpense = checked(projectExpense + partnerExpense)
    const balance = checked(totalIncome - totalExpense)
    const profit = Math.max(0, balance)
    const deficit = Math.max(0, -balance)
    const shares = allocate(Math.abs(balance), weights, units, rounding)
    const distributionRows = partnerRows.map((partner, i) => {
      const profitShare = profit ? shares[i] : 0
      const deficitShare = deficit ? shares[i] : 0
      const result = checked(profitShare - deficitShare - partner.personalBalance)
      return { ...partner, profitShare, deficitShare, result }
    })
    return {
      projectRows,
      distributionRows,
      totalIncome,
      totalExpense,
      balance,
      profit,
      deficit,
      projectBalance,
      personalSurplus,
      personalDeficit,
      projectIncome,
      projectExpense,
      partnerIncome,
      partnerExpense,
      ratioTotal: units / 10000,
    }
  }

  return { calculate }
})()

if (typeof module !== 'undefined' && module.exports) module.exports = ProfitCore
