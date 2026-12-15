'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')

const root = path.join(__dirname, '..')
function scripts() {
  const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8')
  const names = Array.from(html.matchAll(/<script\b[^>]*\bsrc=["'](src\/[^"']+\.js)["']/g), (m) => m[1])
  assert.ok(names.length, 'index.html 应加载账本脚本')
  return names.map(
    (name) => new vm.Script(fs.readFileSync(path.join(root, name), 'utf8'), { filename: name }),
  )
}
const sources = scripts()

// Each test gets its own document, JavaScript globals and in-memory accounts.
function app() {
  const elements = new Map()
  const document = {
    getElementById(id) {
      if (!elements.has(id))
        elements.set(id, {
          id,
          innerHTML: '',
          value: '',
          scrollTop: 0,
          style: {},
          focus() {},
          select() {},
          querySelectorAll() {
            return []
          },
          querySelector() {
            return null
          },
        })
      return elements.get(id)
    },
    addEventListener() {},
    querySelectorAll() {
      return []
    },
  }
  const values = new Map()
  const localStorage = {
    getItem(key) {
      return values.get(key) ?? null
    },
    setItem(key, value) {
      values.set(key, String(value))
    },
    removeItem(key) {
      values.delete(key)
    },
    clear() {
      values.clear()
    },
  }
  const context = vm.createContext({
    document,
    localStorage,
    setTimeout() {},
    clearTimeout() {},
    addEventListener() {},
  })
  context.window = context
  for (const script of sources) script.runInContext(context)
  const run = (code) => vm.runInContext(code, context)
  const act = (cmd) => run('action(' + JSON.stringify(cmd) + ')')
  function record(t, amount, extra = {}) {
    act('new')
    act('kind:' + t)
    run('Object.assign(form,' + JSON.stringify(extra) + ')')
    for (const key of amount) act('key:' + key)
    act('save')
    assert.equal(run('form'), null, '试记应成功保存')
    return run('book.at(-1).id')
  }
  act('ledger:1')
  assert.equal(run('book.length'), 0)
  return { run, act, record }
}

test('切换账本时隔离流水、筛选和回收站，恢复后保留原金额', () => {
  const { run, act, record } = app()
  const id = record(0, '10.02', { note: '临时采购' })
  act('remove:' + id)
  assert.equal(run('trash.length'), 1)
  run("filter={q:'临时采购'}")
  act('ledger:0')
  assert.equal(run('filter.q'), undefined)
  assert.equal(run('trash.some(x=>x.id===' + id + ')'), false)
  act('ledger:1')
  act('setRestore:0')
  assert.equal(run('book[0].n'), 1002)
  assert.equal(run('trash.length'), 0)
  act('ledger:0')
  assert.equal(run('book.some(x=>x.id===' + id + ')'), false)
  act('ledger:1')
  assert.equal(run('book[0].note'), '临时采购')
})

test('逐笔以分计算，账户间转账不计收支，余额随转入转出更新', () => {
  const { run, record, act } = app()
  record(1, '100.20')
  record(0, '9.91+0.10-0.01')
  record(2, '30.55', { a: 0, b: 1 })
  assert.equal(run('sum(monthly(),0)'), 1000)
  assert.equal(run('sum(monthly(),1)'), 10020)
  act('go:账户')
  const text = run("main.innerHTML.replace(/<[^>]+>/g,'')")
  assert.match(text, /账户总余额（元）90\.20/)
  assert.match(text, /现金账户59\.65/)
  assert.match(text, /微信钱包30\.55/)
  act('new')
  act('kind:2')
  run("Object.assign(form,{a:1,b:1,num:'1'})")
  act('save')
  assert.equal(run('book.length'), 3)
})

test('退款冲减支出，超额退款和删除被关联的原支出均被拦截', () => {
  const { run, record, act } = app()
  const id = record(0, '50.55')
  act('trRefund:' + id)
  run("form.num='20.05'")
  act('save')
  assert.equal(run('sum(monthly(),0)'), 3050)
  assert.equal(run('rpGroup(monthly(),0)[0].n'), 3050)
  assert.equal(run('book.at(-1).refId'), id)
  act('trRefund:' + id)
  assert.equal(run('Number(form.num)'), 30.5)
  run("form.num='30.51'")
  act('save')
  assert.equal(run('book.length'), 2)
  act('close')
  act('remove:' + id)
  assert.equal(run('book.length'), 2)
  act('trRefund:' + id)
  act('save')
  assert.equal(run('sum(monthly(),0)'), 0)
  assert.equal(run('sum(monthly(),1)'), 0)
})

test('按日期、账户、成员、商家、项目、分类、金额及关键字组合筛选', () => {
  const { run, record, act } = app()
  const lastMonth = run("shift(ym(today)+'-01',-1)")
  record(0, '12.02', { j: 2, m: 1, note: 'ItemA' })
  record(0, '12.02', { j: 1, m: 1, note: 'ItemB' })
  record(0, '12.02', { j: 2, m: 1, note: 'ItemC', d: lastMonth })
  record(2, '3.25', { a: 1, b: 2 })
  run("flow({c:parentCat(cats[0][0]),p:0,m:1,j:2,min:'12.02',max:'12.02',q:'item'})")
  assert.equal(run('filtered().map(x=>x.note).join()'), 'ItemA')
  run('filter={a:2}')
  assert.equal(run('filtered()[0].t'), 2)
  act('trClear')
  assert.equal(run('filtered().length'), 3)
  assert.equal(run('rpMatch({period:0,j:2,m:1,p:0,out:0}).length'), 1)
  assert.equal(run('rpMatch({period:1})[0].note'), 'ItemC')
  assert.equal(run('rpMatch({period:4,from:today,to:today}).length'), 3)
  assert.equal(run('rpMatch({period:5}).length'), 4)
})

test('CSV 保留中文、逗号、引号和换行，保护文本字段，报表汇总退款并排除转账', () => {
  const { run, record, act } = app()
  const id = record(0, '42.35', { note: '采购,"样品"\n蓝色' })
  record(0, '7.01', { note: '=1+2' })
  record(2, '1.02')
  act('trRefund:' + id)
  run("form.num='1.23'")
  act('save')
  const csv = run('rpEncode(rpRows({period:0,mode:0}))')
  assert.ok(csv.startsWith('\ufeff'))
  assert.ok(csv.includes('"采购,""样品""\n蓝色"'))
  assert.ok(csv.includes('"\'=1+2"'))
  assert.ok(csv.includes(',-1.23,'))
  assert.equal(run('rpRows({period:0,mode:0}).length'), 5)
  assert.equal(run('rpRows({period:0,mode:1}).length'), 2)
  assert.equal(run('rpRows({period:0,mode:1})[1][4]'), 4813)
  assert.equal(run('rpRows({period:0,mode:1})[1][5]'), 3)
})

test('预算与收入目标按月、账本独立保存，重置后清除', () => {
  const { run, act } = app()
  function setGoal(value) {
    act('rp-edit')
    run("$('rp-n').value=" + JSON.stringify(value))
    act('rp-set')
  }
  act('go:预算')
  setGoal('555.55')
  act('rp-target:1')
  setGoal('888.88')
  act('rp-target:0')
  assert.equal(run('rpGoal()'), 55555)
  act('month:-1')
  assert.equal(run('rpGoal()'), 0)
  setGoal('111.11')
  act('ledger:0')
  act('go:预算')
  setGoal('777.77')
  act('ledger:1')
  act('go:预算')
  assert.equal(run('rpGoal()'), 55555)
  act('rp-target:1')
  assert.equal(run('rpGoal()'), 88888)
  act('rp-target:0')
  act('month:-1')
  assert.equal(run('rpGoal()'), 11111)
  act('restore')
  assert.equal(run('rpBudgets.size'), 0)
})
