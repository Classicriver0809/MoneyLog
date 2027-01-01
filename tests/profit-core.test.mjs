import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import vm from 'node:vm'

const source = readFileSync(new URL('../src/profit-core.js', import.meta.url), 'utf8')
const { calculate } = vm.runInNewContext(source + '\nProfitCore')
const column = (result, key) => Array.from(result.distributionRows, (p) => p[key])
const participants = (...ratios) => ratios.map((ratio) => ({ ratio }))

test('项目净额加个人盈余、减个人垫付，再分配利润，保留原行信息', () => {
  const projects = [{ name: '  门店  ', income: 12000, expense: 1000 }, { expense: 1000 }]
  const partners = [
    { name: '甲', id: 7, income: 3000, expense: 1000, ratio: '1.5' },
    { name: '乙', expense: 4000, ratio: '.5' },
    { name: '', ratio: 0 },
  ]
  const result = calculate(projects, partners)
  assert.equal(result.projectRows[0].displayName, '门店')
  assert.equal(result.projectRows[1].displayName, '项目 2')
  assert.equal(result.projectRows[1].balance, -1000)
  assert.equal(result.distributionRows[2].displayName, '参与人 3')
  assert.equal(result.distributionRows[0].id, 7)
  assert.equal(result.projectBalance, 10000)
  assert.equal(result.personalSurplus, 2000)
  assert.equal(result.personalDeficit, 4000)
  assert.equal(result.totalIncome, 15000)
  assert.equal(result.totalExpense, 7000)
  assert.equal(result.profit, 8000)
  assert.equal(result.deficit, 0)
  assert.equal(result.ratioTotal, 2)
  assert.deepEqual(column(result, 'ratio'), [1.5, 0.5, 0])
  assert.deepEqual(column(result, 'profitShare'), [6000, 2000, 0])
  assert.deepEqual(column(result, 'result'), [4000, 6000, 0])
  assert.equal(partners[0].ratio, '1.5')
  assert.equal(projects[0].balance, undefined)
})

test('亏损时只分摊资金缺口，负支出冲减费用，零份额仍可收回垫付', () => {
  const result = calculate(
    [{ expense: 400 }],
    [{ expense: -100, ratio: 1 }, { ratio: '3.' }, { expense: 500, ratio: 0 }],
  )
  assert.equal(result.balance, -800)
  assert.equal(result.profit, 0)
  assert.equal(result.deficit, 800)
  assert.deepEqual(column(result, 'profitShare'), [0, 0, 0])
  assert.deepEqual(column(result, 'deficitShare'), [200, 600, 0])
  assert.deepEqual(column(result, 'result'), [-300, -600, 500])
})

test('没有项目时可单独使用成员收支，收支持平仍需结清个人账目', () => {
  const result = calculate([], [{ income: 302, ratio: 1 }, { expense: 302, ratio: 1 }])
  assert.equal(result.balance, 0)
  assert.deepEqual(column(result, 'result'), [-302, 302])
  assert.deepEqual(column(result, 'profitShare'), [0, 0])
  assert.deepEqual(column(result, 'deficitShare'), [0, 0])
})

test('原工具末人补差和最大余数法分别处理一分尾差，亏损分配遵循同样规则', () => {
  for (const [field, output] of [['income', 'profitShare'], ['expense', 'deficitShare']]) {
    const projects = [{ [field]: 101 }]
    const people = participants('0.0003', 0.0003, 0)
    assert.deepEqual(column(calculate(projects, people), output), [51, 51, -1])
    assert.deepEqual(column(calculate(projects, people, 'remainder'), output), [51, 50, 0])
    const uneven = calculate([{ [field]: 3 }], participants(2, 1, 0, 2), 'remainder')
    assert.deepEqual(column(uneven, output), [1, 1, 0, 1])
  }
})

test('空白或全零比例不分配，保留原始收支供界面提示', () => {
  for (const people of [[], participants('', '0', 0)]) {
    const result = calculate([{ income: 100 }], people)
    assert.equal(result.balance, 100)
    assert.equal(result.ratioTotal, 0)
    assert.ok(result.distributionRows.every((r) => r.profitShare === 0 && r.deficitShare === 0))
  }
})

test('超大金额与小数比例相乘时按分精确舍入，拒绝超限或非法输入', () => {
  const max = Number.MAX_SAFE_INTEGER
  const result = calculate([{ income: max }], participants(0.1, 0.2, 0.3))
  assert.equal(result.ratioTotal, 0.6)
  assert.deepEqual(column(result, 'profitShare'), [1501199875790165, 3002399751580330, 4503599627370496])
  assert.throws(() => calculate([{ income: max }, { income: 1 }], []), /安全范围/)
  assert.throws(() => calculate([{ expense: 0.01 }], []), /整数分/)
  assert.throws(() => calculate([{ income: -2 }], []), /收入/)
  assert.throws(() => calculate([], [], 'unknown'), /尾差/)
  for (const ratio of ['1e2', '0.00001', -1, '.', Infinity, Number.MAX_SAFE_INTEGER])
    assert.throws(() => calculate([], participants(ratio)), /分成比例/)
})

test('不同人数、盈亏和分配方式下，份额与净结算均逐分平衡', () => {
  for (const rounding of ['last', 'remainder']) {
    for (const size of [1, 2, 3, 5, 17]) {
      const partners = Array.from({ length: size }, (_, i) => ({
        ratio: (i + 1) % 3,
        income: i % 4,
        expense: i % 5,
      }))
      for (let n = -50; n <= 50; n++) {
        const result = calculate([{ income: 50, expense: 50 - n }], partners, rounding)
        const sum = (key) => column(result, key).reduce((s, v) => s + v, 0)
        assert.equal(sum('profitShare'), result.profit)
        assert.equal(sum('deficitShare'), result.deficit)
        assert.equal(sum('result'), n)
        if (rounding === 'remainder') {
          for (const p of result.distributionRows) {
            assert.ok(p.profitShare >= 0 && p.deficitShare >= 0)
            if (p.ratio === 0) assert.equal(p.profitShare + p.deficitShare, 0)
          }
        }
      }
    }
  }
})
