import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import vm from 'node:vm'

// Run the published page's scripts in document order, including a single-file build.
const page = new URL('../index.html', import.meta.url)
const html = readFileSync(page, 'utf8')
const scripts = []
for (const [, attrs, inline] of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)) {
  const path = attrs.match(/\bsrc=["'](?:\.\/)?(src\/[\w.-]+\.js)["']/i)?.[1]
  if (path) scripts.push(new vm.Script(readFileSync(new URL(path, page), 'utf8'), { filename: path }))
  else if (inline.trim()) scripts.push(new vm.Script(inline, { filename: 'index.html' }))
}
assert.ok(scripts.length, 'index.html must contain the application scripts')

// March 1 falls on a Friday in 2024. Its week includes the leap day.
class TestDate extends Date {
  static now() {
    return new Date(2024, 2, 1, 12, 30).getTime()
  }
  constructor(...args) {
    super(...(args.length ? args : [TestDate.now()]))
  }
}

function memoryStorage() {
  const entries = new Map()
  return {
    get length() {
      return entries.size
    },
    key: (i) => [...entries.keys()][i] ?? null,
    getItem: (k) => entries.get(String(k)) ?? null,
    setItem: (k, v) => entries.set(String(k), String(v)),
    removeItem: (k) => entries.delete(String(k)),
    clear: () => entries.clear(),
  }
}

function ledger() {
  const elements = new Map()
  const downloads = []
  const blobs = new Map()
  const listeners = new Map()
  function node(id = '') {
    return {
      id,
      value: '',
      innerHTML: '',
      textContent: '',
      scrollTop: 0,
      dataset: {},
      style: {},
      addEventListener() {},
      append() {},
      remove() {},
      select() {},
      focus() {},
      querySelector: () => null,
      querySelectorAll: () => [],
      click() {
        if (this.download) downloads.push({ name: this.download, blob: blobs.get(this.href) })
      },
    }
  }
  function field(id) {
    if (!elements.has(id)) elements.set(id, node(id))
    return elements.get(id)
  }
  const document = {
    body: node(),
    createElement: () => node(),
    getElementById: field,
    addEventListener(event, fn) {
      if (!listeners.has(event)) listeners.set(event, [])
      listeners.get(event).push(fn)
    },
    querySelector: () => null,
    querySelectorAll: () => [],
  }
  class TestURL extends URL {
    static createObjectURL(blob) {
      const url = 'blob:test-' + blobs.size
      blobs.set(url, blob)
      return url
    }
    static revokeObjectURL(url) {
      blobs.delete(url)
    }
  }
  const context = vm.createContext({
    document,
    Date: TestDate,
    Blob,
    URL: TestURL,
    URLSearchParams,
    console,
    localStorage: memoryStorage(),
    location: new URL('http://localhost/'),
    addEventListener() {},
    setTimeout() {},
    clearTimeout() {},
  })
  context.window = context
  for (const script of scripts) script.runInContext(context)
  const read = (expression) => structuredClone(vm.runInContext(expression, context))
  const act = (...commands) => commands.forEach((command) => read(`action(${JSON.stringify(command)})`))
  function input(key, value) {
    const target = { dataset: { field: key }, value: String(value) }
    for (const listener of listeners.get('input') ?? []) listener({ target })
  }
  function enter(amount) {
    act(
      'key:清空',
      ...String(amount)
        .split('')
        .map((digit) => 'key:' + digit),
    )
  }
  function add(amount, { type = 0, category = 0, ...fields } = {}) {
    const count = read('book.length')
    act('new', 'kind:' + type, 'cat:' + category)
    for (const [key, value] of Object.entries(fields)) input(key, value)
    enter(amount)
    act('save')
    assert.equal(read('book.length'), count + 1, field('toast').textContent)
    return read('book.at(-1).id')
  }
  function createBook(name) {
    act('create:账本')
    field('newName').value = name
    act('make:账本')
    assert.equal(read('bookName'), name)
    return read('currentBook')
  }
  const id = createBook('回归测试')
  assert.equal(read('book.length'), 0)
  return { act, add, field, downloads, read, enter, input, createBook, id }
}

test('小数加减按分计算，编辑保留原流水标识，复制生成新记录', () => {
  const { act, add, read, enter } = ledger()
  const id = add('0.1+0.2+12-1.01', { note: '门店采购' })
  assert.equal(read('book[0].n'), 1129)
  act('edit:' + id)
  enter('8.01')
  act('save')
  assert.deepEqual(read('book.map(x => [x.id,x.n,x.note])'), [[id, 801, '门店采购']])
  act('trCopy:' + id, 'save')
  assert.notEqual(read('book[1].id'), id)
  assert.equal(read('sum(monthly(),0)'), 1602)
  act('new')
  enter('1-2')
  act('save')
  assert.equal(read('book.length'), 2)
})

test('部分退款冲减支出，拒绝超额退款以及删除有关联退款的原记录', () => {
  const { act, add, enter, read } = ledger()
  const id = add('10.01')
  act('trRefund:' + id)
  enter('2.55')
  act('save')
  assert.deepEqual(read('book.map(x => x.n)'), [1001, -255])
  assert.equal(read('sum(book,0)'), 746)
  assert.equal(read('sum(book,1)'), 0)
  act('trRefund:' + id)
  enter('7.47')
  act('save')
  assert.equal(read('book.length'), 2)
  enter('7.46')
  act('save', 'delete:' + id, 'remove:' + id)
  assert.equal(read('sum(book,0)'), 0)
  assert.equal(read('book.length'), 3)
  assert.equal(read('trash.length'), 0)
})

test('回收站恢复保留金额与 ID，退款须在原支出之后恢复', () => {
  const { act, add, read } = ledger()
  const id = add('5.10')
  act('trRefund:' + id, 'save')
  const refund = read('book.at(-1).id')
  for (const key of [refund, id]) act('delete:' + key, 'remove:' + key)
  act('go:流水回收站', 'setRestore:0')
  assert.equal(read('trash.length'), 2)
  assert.equal(read('book.length'), 0)
  act('setRestore:1')
  assert.deepEqual(read('book.map(x => [x.id,x.n])'), [[id, 510]])
  act('setRestore:0')
  assert.equal(read('book[1].refId'), id)
  assert.equal(read('sum(book,0)'), 0)
  assert.equal(read('trash.length'), 0)
  assert.match(read('logs.join(" ")'), /恢复/)
})

test('转账改变两个账户的余额，收支和总资产不变，同一账户间禁止转账', () => {
  const { act, add, read, input, enter } = ledger()
  add('100', { type: 1 })
  const transfer = add('25.75', { type: 2, a: 0, b: 1 })
  assert.deepEqual(read('[sum(book,1),sum(book,0)]'), [10000, 0])
  const balances = read('accounts()').replace(/<[^>]+>/g, ' ')
  assert.match(balances, /100\.00[\s\S]+74\.25[\s\S]+25\.75/)
  act('acct:1')
  assert.deepEqual(read('filtered().map(x => x.id)'), [transfer])
  act('new', 'kind:2')
  input('a', 0)
  input('b', 0)
  enter('1')
  act('save')
  assert.equal(read('book.length'), 2)
})

test('成员筛选和切换账本分别保留所属流水、成员及当前记账人', () => {
  const { act, add, read, field, createBook, id } = ledger()
  add('20')
  act('go:成员', 'setInvite')
  field('stName').value = '小林'
  field('stRole').value = '1'
  act('setCreate', 'setUse:1')
  const own = add('18.88', { m: 2, j: 1 })
  act('setFlows:1')
  assert.deepEqual(read('filtered().map(x => x.id)'), [own])
  assert.equal(read('rpMatch({period:0,p:1,m:2,j:1})[0].n'), 1888)
  const other = createBook('第二个账本')
  assert.deepEqual(read('[people.length,active,book.length,trash.length]'), [1, 0, 0, 0])
  add('9.9')
  act('ledger:' + id)
  assert.deepEqual(read('[people[1],active,sum(book,0)]'), ['小林', 1, 3888])
  act('ledger:' + other)
  assert.deepEqual(read('[people.length,active,sum(book,0)]'), [1, 0, 990])
})

test('日历按选中日记账，闰日、跨月周和跨年周期的起止日期都计入统计', () => {
  const { act, add, read } = ledger()
  add('1', { d: '2023-12-31' })
  add('2', { d: '2024-01-01' })
  add('3', { d: '2024-02-26' })
  act('go:记账日历', 'month:-1', 'pickday:2024-02-29')
  add('4')
  assert.equal(read('book.at(-1).d'), '2024-02-29')
  act('home')
  add('5')
  add('6', { d: '2024-03-03' })
  add('7', { d: '2024-03-04' })
  act('period:0')
  assert.deepEqual(read('filtered().map(x=>x.n)'), [600, 500, 400, 300])
  assert.deepEqual(read('[0,1,2,3].map(period=>sum(rpMatch({period}),0))'), [1800, 700, 2700, 100])
  assert.equal(read("sum(rpMatch({period:4,from:'2024-02-29',to:'2024-03-01'}),0)"), 900)
})

test('预算按账本、年月和收支类型分开保存，无效金额不覆盖原值', () => {
  const { act, add, read, field, createBook, id } = ledger()
  function setTarget(amount) {
    act('rp-edit')
    field('rp-n').value = amount
    act('rp-set')
  }
  add('28')
  act('go:预算')
  setTarget('25.55')
  assert.equal(read('rpGoal()'), 2555)
  assert.match(field('main').innerHTML, /超出预算[\s\S]*2\.45/)
  setTarget('25.555')
  assert.equal(read('rpGoal()'), 2555)
  act('close', 'rp-target:1')
  setTarget('88')
  assert.equal(read('rpGoal()'), 8800)
  act('month:-1')
  assert.equal(read('rpGoal()'), 0)
  act('thismonth', 'rp-target:0')
  assert.equal(read('rpGoal()'), 2555)
  createBook('另一本')
  act('go:预算')
  assert.equal(read('rpGoal()'), 0)
  act('ledger:' + id, 'go:预算')
  assert.equal(read('rpGoal()'), 2555)
})

test('报表按一级分类合并，明细按二级分类下钻，报表导出排除转账', () => {
  const { act, add, read, field } = ledger()
  add('20')
  add('3', { category: 2 })
  add('4', { category: 1 })
  add('8', { type: 2 })
  add('12', { type: 1 })
  act('go:报表', 'rp-chart:1')
  assert.match(field('main').innerHTML, /饼图/)
  assert.deepEqual(read('rpGroup(monthly(),0).map(g=>[g.c,g.n])'), [
    ['货品材料', 2300],
    ['物流配送', 400],
  ])
  act('rp-drill:0-0', 'rp-item:0-0-1')
  assert.deepEqual(read('filtered().map(x=>x.c)'), ['包装材料'])
  const rows = read('rpRows({mode:1,period:0}).slice(1)')
  assert.equal(rows.length, 4)
  assert.equal(
    rows.some((row) => row[1] === '转账'),
    false,
  )
  assert.equal(
    rows.reduce((total, row) => total + row[4], 0),
    3900,
  )
})

test('CSV 下载保留中文、金额、逗号与双引号，文本按原义导出并支持无匹配项', async () => {
  const { act, add, downloads, read, field } = ledger()
  const id = add('10.50', { note: '=样本,"甲"', m: 1, j: 1 })
  act('trRefund:' + id, 'save')
  add('1', { m: 2 })
  act('go:数据导出', 'rp-pick:m-1', 'rp-save')
  assert.equal(downloads.length, 1)
  const { name, blob } = downloads[0]
  assert.match(name, /流水.*\.csv$/)
  const csv = Buffer.from(await blob.arrayBuffer()).toString('utf8')
  assert.ok(csv.startsWith('\ufeff"日期"'))
  assert.equal(csv.split('\r\n').length, 3)
  assert.ok(csv.includes(',"退款",'))
  assert.ok(csv.includes(',-10.50,'))
  assert.ok(csv.includes(',10.50,'))
  assert.ok(csv.includes(`"'=样本,""甲"""`))
  assert.deepEqual(read('rpRows({...rpEx,mode:1}).at(-1).slice(4)'), [0, 2])
  act('rp-pick:j-2', 'rp-save')
  assert.equal(downloads.length, 1)
  assert.match(field('toast').textContent, /没有/)
})

test('利润分成 CSV 以所选账本权限为准，金额、份数与应收应缴可复核', async () => {
  const { downloads, read, field } = ledger()
  const exportProfit = (role, ratio = 1.5) => read(`rpProfitDownload(
    { bookName: '分店', roles: ['管理员', '${role}'], active: 1 }, '2024-03', 'manual', 'remainder',
    ProfitCore.calculate(
      [{ name: '=样本,"甲"', income: 1100, expense: 200 }],
      [{ name: '店员甲', income: 2100, expense: 100, ratio: ${ratio / 3} },
       { name: '店员乙', expense: 100, ratio: ${ratio} }], 'remainder')
  )`)
  assert.equal(read('stIsAdmin()'), true)
  exportProfit('成员')
  exportProfit('合伙人')
  assert.match(field('toast').textContent, /所选账本/)
  exportProfit('管理员', 0)
  assert.match(field('toast').textContent, /比例/)
  assert.equal(downloads.length, 0)
  read("roles[active] = '成员'")
  exportProfit('财务')
  assert.equal(downloads.length, 1)
  assert.equal(downloads[0].name, '分店-利润分成-2024-03-手动录入.csv')
  const csv = await downloads[0].blob.text()
  assert.ok(csv.includes(`"'=样本,""甲""",11.00,2.00,9.00`))
  assert.ok(csv.includes('"店员甲",21.00,1.00,20.00,0.00,20.00,0.5,7.00,0.00,-13.00'))
  assert.ok(csv.includes('"店员乙",0.00,1.00,-1.00,1.00,0.00,1.5,21.00,0.00,22.00'))
  assert.ok(csv.endsWith('"参与人合计",21.00,2.00,19.00,1.00,20.00,2,28.00,0.00,9.00'))
})

test('成员可见他人流水，仅能更改本人流水。合伙人只读，财务可维护流水', () => {
  const { act, field, add, read } = ledger()
  const original = add('25')
  for (const [i, name] of ['店员', '合伙人', '会计'].entries()) {
    act('setInvite')
    field('stName').value = name
    field('stRole').value = String(i + 1)
    act('setCreate')
  }
  act('setUse:1', 'go:流水')
  assert.equal(read('filtered().length'), 1)
  act('edit:' + original, 'remove:' + original, 'trRefund:' + original)
  assert.equal(read('form'), null)
  assert.equal(read('book.length'), 1)
  const mine = add('5')
  act('remove:' + mine)
  assert.equal(read('book.length'), 1)
  act('setUse:2', 'new', 'remove:' + original)
  assert.equal(read('form'), null)
  assert.equal(read('book.length'), 1)
  act('setUse:3', 'remove:' + original)
  assert.equal(read('book.length'), 0)
})

test('封账限制命中范围的增删改及恢复，未封账户不受影响', () => {
  const { act, add, field, read, enter } = ledger()
  const original = add('7.80')
  const removed = add('6')
  act('remove:' + removed, 'go:封账', 'seal')
  field('sealFrom').value = field('sealTo').value = '2024-03-01'
  field('sealTitle').value = '第一次结账'
  field('scopea').value = '0'
  act('sealSet', 'remove:' + original, 'edit:' + original, 'setRestore:0')
  assert.equal(read('book.length'), 1)
  assert.equal(read('form'), null)
  act('new')
  enter('10')
  act('save')
  assert.equal(read('book.length'), 1)
  act('close')
  add('7', { a: 1 })
  act('unseal:0', 'setRestore:0')
  assert.equal(read('book.length'), 3)
})
test('本机试用需主动开启，保存不含附图，可恢复记录与关闭保存', () => {
  const { act, add, read } = ledger()
  add('5.2', { photo: 'blob:localimage' })
  assert.equal(read('localStorage.length'), 0)
  act('localOn')
  assert.equal(read('remembered'), true)
  assert.ok(!read('localStorage.getItem(localKey)').includes('localimage'))
  add('10.3')
  read('seed();loadMemory()')
  assert.equal(read('bookName'), '回归测试')
  assert.equal(read('sum(book,0)'), 1550)
  act('localOff')
  assert.equal(read('localStorage.length'), 0)
})
