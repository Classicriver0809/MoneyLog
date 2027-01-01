import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import vm from 'node:vm'

const source = readFileSync(new URL('../src/profit-month.js', import.meta.url), 'utf8')
const profitMonth = vm.runInNewContext(source + '\nprofitMonth')

test('monthly split uses the recorder and refund date, excludes transfers, trash and adjacent months', () => {
  const ledger = {
    people: ['甲', '乙'],
    book: [
      { id: 1, d: '2024-01-31', t: 0, n: 2701, p: 0 },
      { id: 2, d: '2024-02-01', t: 1, n: 9300, p: 0, j: 1 },
      { id: 3, d: '2024-02-02', t: 1, n: 1, p: 0, j: 2 },
      { id: 4, d: '2024-02-04', t: 0, n: 102, p: 1, j: 1 },
      { id: 5, d: '2024-02-15', t: 2, n: 600, p: 0 },
      { id: 6, d: '2024-02-29', t: 0, n: -2701, p: 1, refId: 1 },
      { id: 7, d: '2024-03-01', t: 1, n: 800, p: 0 },
    ],
    trash: [{ d: '2024-02-03', t: 0, n: 42, p: 0 }],
  }
  const original = structuredClone(ledger)
  const result = profitMonth(ledger, '2024-02')
  assert.deepEqual(structuredClone(result), {
    partners: [
      { name: '甲', income: 9301, expense: 0, ratio: 1, count: 2, member: 0 },
      { name: '乙', income: 0, expense: -2599, ratio: 1, count: 2, member: 1 },
    ],
    count: 4,
  })
  result.partners[0].name = '自定义'
  assert.deepEqual(ledger, original)
})

test('active readers stay in the calculation and disabled members keep their original index and activity', () => {
  const ledger = {
    people: ['甲', '乙', '丙', '丁'],
    enabled: [true, false, true, false],
    roles: ['管理员', '成员', '合伙人', '财务'],
    book: [
      { d: '2025-03-01', t: 2, n: 150, p: 1 },
      { d: '2025-03-01', t: 0, n: 20, p: 3 },
    ],
  }
  const result = profitMonth(ledger, '2025-03')
  assert.deepEqual(structuredClone(result), {
    partners: [
      { name: '甲', income: 0, expense: 0, ratio: 1, count: 0, member: 0 },
      { name: '丙', income: 0, expense: 0, ratio: 1, count: 0, member: 2 },
      { name: '丁', income: 0, expense: 20, ratio: 0, count: 1, member: 3 },
    ],
    count: 1,
  })
})

test('switching between ledgers never carries totals across identical member names', () => {
  const populated = { people: ['甲'], book: [{ d: '2025-12-31', t: 1, n: 500, p: 0 }] }
  const empty = { people: ['甲'], book: [] }
  assert.equal(profitMonth(populated, '2025-12').partners[0].income, 500)
  assert.equal(profitMonth(empty, '2025-12').partners[0].income, 0)
  assert.equal(profitMonth(populated, '2026-01').count, 0)
})

test('bad member indices, periods, dates and unsafe monetary values block a misleading result', () => {
  const entry = { d: '2025-02-01', t: 1, n: 42, p: 0 }
  const ledger = { people: ['甲'], book: [entry] }
  const read = (overrides) => profitMonth({ ...ledger, book: [{ ...entry, ...overrides }] }, '2025-02')
  for (const p of [undefined, -1, 1, '0', null]) assert.throws(() => read({ p }), /成员/)
  assert.throws(() => profitMonth({ ...ledger, enabled: [] }, '2025-02'), /不完整/)
  assert.throws(() => profitMonth(ledger, '2025-13'), /月份/)
  assert.throws(() => read({ d: '2025-02-29' }), /日期/)
  assert.throws(() => read({ t: 3 }), /类型/)
  for (const n of [1.2, -1, '100', NaN]) assert.throws(() => read({ n }), /金额/)
  const book = [entry, { ...entry, n: Number.MAX_SAFE_INTEGER }]
  assert.throws(() => profitMonth({ ...ledger, book }, '2025-02'), /金额/)
})
