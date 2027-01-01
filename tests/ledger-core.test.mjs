import assert from 'node:assert/strict'
import { test } from 'node:test'
import vm from 'node:vm'
import * as server from '../server/ledger.mjs'
import { publicFiles } from '../server/shell.mjs'

test('浏览器与服务端共用账本操作，记账、权限和分成结果一致', () => {
  const files = publicFiles()
  const scripts = [...files.get('/demo').matchAll(/<script src="(src\/[^"]+)"/g)].map(([, path]) => path)
  const index = scripts.indexOf('src/ledger-core.js')
  assert.ok(index >= 0 && index < scripts.indexOf('src/instant.js'))
  const context = vm.createContext()
  vm.runInContext('Object.hasOwn = undefined', context)
  for (const file of scripts.filter((path) => /\/(profit-core|profit-month|ledger-core)\.js$/.test(path)))
    vm.runInContext(files.get('/' + file).toString(), context)
  const client = vm.runInContext('LedgerCore', context)
  const local = client.createLedger('店铺')
  const remote = server.createLedger('店铺')
  const op = (actor, command, status) => {
    const run = (core, ledger, input) => core.applyOperation(ledger, actor, input)
    const input = vm.runInContext('(' + JSON.stringify(command) + ')', context)
    for (const execute of [() => run(client, local, input), () => run(server, remote, command)]) {
      if (status) assert.throws(execute, { status })
      else execute()
    }
    const withoutTime = (ledger) => ({
      ...structuredClone(ledger),
      logs: Array.from(ledger.logs, (line) => line.slice(24)),
      profitShares: Array.from(ledger.profitShares, ({ at, ...share }) => structuredClone(share)),
    })
    assert.deepEqual(withoutTime(local), withoutTime(remote))
  }
  for (const ledger of [local, remote]) {
    ledger.people.push('店主', '小林')
    ledger.roles.push('管理员', '成员')
  }
  op(0, { type: 'save', entry: { p: 0, t: 1, n: 300, d: '2026-03-12', time: '10:15', c: '服务收入', a: 0 } })
  op(1, { type: 'remove', id: 1 }, 403)
  op(0, {
    type: 'shareProfit', period: '2026-03', mode: 'ledger', rounding: 'last', projects: [],
    partners: [{ member: 0, ratio: 1 }, { member: 1, ratio: 1 }],
  })
  assert.equal(local.profitShares[0].partners[0].income, 300)
})
