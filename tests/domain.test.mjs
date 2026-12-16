import test from 'node:test'
import assert from 'node:assert/strict'
import { createLedger, applyOperation } from '../server/ledger.mjs'

const expense = (data = {}) => ({
  d: '2024-02-29',
  a: 0,
  p: 1,
  t: 0,
  n: 1000,
  c: '进货支出',
  ...data,
})
const save = (entry) => ({ type: 'save', entry })

function fixture() {
  const ledger = createLedger('门店')
  ledger.people = ['店主', '小林', '小苏', '出纳', '合伙人', '已离职']
  ledger.roles = ['管理员', '成员', '成员', '财务', '合伙人', '已停用']
  const run = (index, operation) => applyOperation(ledger, index, operation)
  const reject = (index, operation, status) => {
    const before = structuredClone(ledger)
    assert.throws(() => run(index, operation), { status })
    assert.deepEqual(ledger, before, '拒绝操作不能改变账本、编号或日志')
  }
  return { ledger, run, reject }
}

test('服务端账本没有样例数据，按账本生成稳定编号并记录操作人', () => {
  const { ledger, run } = fixture()
  assert.deepEqual(ledger.book, [])
  const input = expense({ note: '春季到货' })
  run(1, save(input))
  run(2, save(expense({ p: 2, time: '12:24' })))
  assert.equal(ledger.serial, 2)
  assert.deepEqual(
    ledger.book.map((x) => x.id),
    [1, 2],
  )
  assert.match(ledger.book[0].time, /^\d\d:\d\d$/)
  assert.equal(ledger.book[1].time, '12:24')
  assert.match(ledger.logs[0], /^\d{4}-\d\d-\d\dT.*Z · 小苏 · 新增流水 #2 进货支出 10\.00 元$/)
  assert.equal(ledger.logs.length, 2)
  input.note = '修改原始输入'
  assert.equal(ledger.book[0].note, '春季到货')
  assert.equal(createLedger('新店').serial, 0)
})

test('拒绝越权操作，流水归属不可更换，财务可修改或删除但不能恢复', () => {
  const { ledger, run, reject } = fixture()
  run(1, save(expense()))
  const x = ledger.book[0]
  for (const actor of [0, 2, 3, 4, 5, 6, -1, '1']) reject(actor, save(expense()), 403)
  for (const actor of [2, 4, 5]) {
    reject(actor, save({ ...x, n: 1100 }), 403)
    reject(actor, { type: 'remove', id: x.id }, 403)
    reject(actor, save(expense({ p: actor, n: -200, refId: x.id })), 403)
  }
  for (const actor of [0, 1, 3]) reject(actor, save({ ...x, p: 2 }), 403)
  run(1, save({ ...x, n: 1200 }))
  run(3, save({ ...x, n: 2000 }))
  assert.equal(ledger.book[0].n, 2000)
  assert.equal(ledger.book[0].p, 1)
  run(3, { type: 'remove', id: x.id })
  for (const actor of [1, 3]) reject(actor, { type: 'restore', id: x.id }, 403)
  run(0, { type: 'restore', id: x.id })
  assert.equal(ledger.book[0].id, x.id)
  reject(0, { type: 'restore', id: x.id }, 409)
  reject(1, { type: 'remove', id: 999 }, 409)
})

test('多笔退款在编辑、删除及恢复时重新计算剩余额度，原付款和关联关系受保护', () => {
  const { ledger, run, reject } = fixture()
  const refund = (n, overrides = {}) => expense({ refId: 1, n, ...overrides })
  run(1, save(expense()))
  run(1, save(refund(-400)))
  run(3, save(refund(-600, { p: 3 })))
  reject(1, save(refund(-1)), 409)
  reject(1, save(refund(-401, { id: 2 })), 409)
  reject(0, save(expense({ id: 1, n: 300 })), 409)
  reject(0, { type: 'remove', id: 1 }, 409)
  reject(1, save(refund(-200, { id: 2, refId: 3 })), 422)
  reject(1, save(expense({ id: 2, n: 200 })), 422)
  reject(1, save(refund(-100, { c: '餐饮' })), 422)
  reject(1, save(refund(-300, { refId: 2 })), 422)
  run(1, save(refund(-300, { id: 2 })))
  run(1, { type: 'remove', id: 2 })
  run(1, save(refund(-400)))
  reject(0, { type: 'restore', id: 2 }, 409)
  run(1, { type: 'remove', id: 4 })
  run(3, { type: 'remove', id: 3 })
  run(1, { type: 'remove', id: 1 })
  reject(0, { type: 'restore', id: 2 }, 409)
  run(0, { type: 'restore', id: 1 })
  run(0, { type: 'restore', id: 2 })
  assert.equal(
    ledger.book.reduce((s, x) => s + x.n, 0),
    700,
  )
})

test('封账范围同时检查原流水、新流水、转入账户和回收站，解除后可操作', () => {
  const { run, reject, ledger } = fixture()
  run(0, { type: 'tag', kind: 'm', name: '供应商' })
  run(0, { type: 'tag', kind: 'j', name: '新品' })
  const transfer = expense({ c: '转账', t: 2, a: 0, b: 1, m: 1, j: 1 })
  run(1, save(transfer))
  run(1, save(transfer))
  run(1, { type: 'remove', id: 2 })
  run(1, save({ ...transfer, a: 2, b: 3 }))
  const lock = { title: '月末结算', from: '2024-02-29', to: '2024-02-29', m: 1, j: 1, a: 1, p: 1 }
  run(0, { type: 'seal', lock })
  reject(1, save(transfer), 409)
  reject(0, save({ ...transfer, id: 1, d: '2024-03-01' }), 409)
  reject(3, save({ ...transfer, id: 3 }), 409)
  reject(1, { type: 'remove', id: 1 }, 409)
  reject(0, { type: 'restore', id: 2 }, 409)
  for (const alt of [{ m: 0 }, { j: 0 }, { p: 2 }, { d: '2024-03-01' }, { a: 2, b: 3 }]) {
    run(alt.p ?? 1, save({ ...transfer, ...alt }))
  }
  assert.equal(ledger.book.length, 7)
  reject(1, { type: 'unseal', index: 0 }, 403)
  reject(0, { type: 'unseal', index: -1 }, 409)
  run(0, { type: 'unseal', index: 0 })
  run(0, { type: 'restore', id: 2 })
  run(1, { type: 'remove', id: 1 })
  assert.deepEqual(
    ledger.trash.map((x) => x.id),
    [1],
  )
})

test('设置、分类资料、月预算仅管理员可改，简单模式不接受新转账', () => {
  const { ledger, run, reject } = fixture()
  const operations = [
    { type: 'tag', kind: 'm', name: ' 沃田 ' },
    { type: 'tag', kind: 'j', name: '研发' },
    { type: 'rename', name: '新门店' },
    { type: 'budget', month: '2024-02', kind: 0, n: 2500 },
    { type: 'budget', month: '2024-02', kind: 1, n: 3000 },
    { type: 'mode', value: true },
  ]
  for (const op of operations) {
    for (const actor of [1, 3, 4, 5]) reject(actor, op, 403)
    run(0, op)
  }
  assert.equal(ledger.bookName, '新门店')
  assert.deepEqual(ledger.merchants, ['未指定', '沃田'])
  assert.deepEqual(ledger.projects, ['未指定', '研发'])
  assert.deepEqual(ledger.budgets, { '2024-02|0': 2500, '2024-02|1': 3000 })
  reject(0, operations[0], 409)
  reject(1, save(expense({ t: 2, c: '转账', b: 2 })), 422)
  run(1, save(expense({ m: 1, j: 1 })))
})

test('校验类型、日期、账户、金额和允许字段，未知操作不写入', () => {
  const { reject } = fixture()
  for (const value of [
    {},
    null,
    [],
    { type: 'unknown' },
    { type: 'save', entry: null },
    { type: 'mode', value: true, extra: 1 },
  ])
    reject(0, value, 400)
  for (const data of [{ photo: 'file' }, { num: '1' }, { other: true }]) reject(1, save(expense(data)), 400)
  for (const data of [
    { d: '2023-02-29' },
    { d: '2024-02-30' },
    { d: '2024-2-9' },
    { d: '2200-01-01' },
    { time: '24:00' },
    { time: '0:01' },
    { n: -1 },
    { n: '2' },
    { n: 0 },
    { n: 0.3 },
    { n: 1e11 },
    { n: Infinity },
    { n: NaN },
    { refId: 1 },
    { t: 1 },
    { t: '0' },
    { c: '未知分类' },
    { a: 4 },
    { a: null },
    { m: 1 },
    { j: -1 },
    { note: [] },
    { note: '字'.repeat(121) },
    { t: 2, c: '转账', b: 0 },
    { t: 2, c: '转账' },
    { b: -1 },
    { id: 0 },
  ])
    reject(1, save(expense(data)), 422)
  for (const operation of [
    { type: 'budget', kind: 2, month: '2024-02', n: 1 },
    { type: 'budget', kind: 0, month: '2024-13', n: 1 },
    { type: 'budget', kind: 1, month: '2024-01', n: 0 },
    { type: 'mode', value: 1 },
    { type: 'rename', name: '   ' },
    { type: 'tag', kind: 'x', name: '商家' },
    { type: 'seal', lock: { title: '结算', from: '2024-03-01', to: '2024-02-29' } },
    { type: 'seal', lock: { title: '结算', from: '2024-03-01', to: '2024-03-02', p: 9 } },
  ])
    reject(0, operation, 422)
})
