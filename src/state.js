let people,
  roles,
  bookName,
  merchants,
  projects,
  trash,
  logs,
  simpleMode,
  currentBook,
  allBooks = [],
  serial = 0,
  book = [],
  budget = 0,
  mask = false,
  view = '首页',
  month = ym(today),
  active = 0,
  form = null,
  reportType = 0,
  filter = {},
  historyStack = [],
  timer
const accts = ['现金账户', '微信钱包', '支付宝', '储蓄卡'],
  types = ['支出', '收入', '转账']
const cats = [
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
const parentCat = (c) =>
  ({
    进货支出: '货品材料',
    运费: '物流配送',
    包装材料: '货品材料',
    房租: '房租水电',
    水电费: '房租水电',
    餐饮: '日常费用',
    出行交通: '日常费用',
    办公用品: '办公设备',
    广告推广: '营销推广',
    员工工资: '人工费用',
    设备采购: '办公设备',
    主营业务收入: '经营收入',
    服务收入: '经营收入',
  })[c] || c
const icons = [
    'bag',
    'car',
    'gift',
    'house',
    'food',
    'utility',
    'car',
    'pencil',
    'bars',
    'members',
    'wallet',
    'dot',
    'cash',
    'wallet',
    'gift',
    'swap',
  ],
  tints = [2, 1, 6, 3, 0, 1, 7, 4, 5, 0, 1, 7, 5, 0, 5, 1]
function mark(c) {
  let i = cats.flat().indexOf(c)
  return badge(icons[i] || 'book', tints[i] ?? 0)
}
function newLedger(name, full = false) {
  const data = {
    bookName: name,
    people: full ? ['小满', '阿禾'] : ['小满'],
    roles: full ? ['管理员', '成员'] : ['管理员'],
    merchants: ['未指定', '青石商行', '禾木工坊', '零售客户', '安达物流'],
    projects: ['未指定', '门店经营', '线上商城', '新品筹备'],
    trash: [],
    logs: [],
    simpleMode: false,
    active: 0,
    book: [],
    mask: false,
  }
  if (full) {
    let samples = [
      [0, 12, 186000, 1, 1, '门店收款', 3, 1],
      [0, 0, 28650, 0, 0, '补充库存', 1, 1],
      [0, 1, 1830, 2, 0, '样品快递', 4, 3],
      [1, 0, 16720, 0, 1, '采购面料', 2, 1],
      [1, 2, 6820, 1, 0, '定制纸盒', 2, 2],
      [2, 15, 100000, 3, 1, '备用金', 0, 1],
      [3, 12, 96000, 2, 0, '线上订单', 3, 2],
      [3, 0, 32280, 0, 1, '门店进货', 1, 1],
      [4, 5, 17530, 3, 0, '店铺电费', 0, 1],
      [5, 0, 54900, 0, 0, '进货尾款', 2, 3],
      [6, 13, 52000, 2, 1, '定制服务', 3, 2],
      [7, 0, 143000, 0, 0, '首批货款', 1, 1],
      [8, 12, 228000, 1, 1, '零售收款', 3, 1],
      [9, 7, 5800, 0, 1, '打印纸', 2, 1],
      [10, 2, 23600, 0, 0, '快递袋', 2, 2],
      [11, 12, 121600, 1, 0, '门店收款', 3, 1],
      [12, 6, 4500, 0, 0, '出行', 0, 3],
      [13, 0, 37500, 0, 1, '材料预付', 1, 1],
      [14, 12, 135000, 1, 0, '预售款', 3, 3],
      [15, 3, 108000, 3, 0, '店面月租', 0, 1],
      [17, 0, 215000, 0, 1, '批量进货', 1, 1],
      [22, 12, 642000, 1, 0, '团购', 3, 2],
      [28, 9, 430000, 3, 1, '月度工资', 0, 1],
      [31, 0, 182000, 0, 0, '季节补货', 2, 1],
      [35, 12, 708000, 2, 1, '网络订单', 3, 2],
      [52, 12, 307600, 0, 1, '门店收款', 3, 1],
      [63, 3, 108000, 3, 0, '店面月租', 0, 1],
      [349, 0, 74700, 0, 0, '包装盒', 2, 3],
      [377, 13, 325000, 0, 1, '服务费', 3, 2],
    ]
    for (let [days, i, n, a, p, note, m, j] of samples.reverse())
      data.book.push({
        id: ++serial,
        d: shift(today, -days),
        time: two(9 + (serial % 10)) + ':' + two((serial * 11) % 60),
        t: i < 12 ? 0 : i < 15 ? 1 : 2,
        c: cats.flat()[i],
        n,
        a,
        p,
        note,
        m,
        j,
        b: a === 0 ? 1 : 0,
      })
    data.trash.push({
      id: ++serial,
      d: shift(today, -4),
      time: '16:10',
      t: 0,
      c: '包装材料',
      n: 3200,
      a: 0,
      b: 1,
      p: 0,
      note: '收纳袋',
      m: 1,
      j: 2,
    })
    data.logs = ['小满 · 删除流水 包装材料 32.00 元']
  }
  return data
}
function saveLedger() {
  if (onlineMode) {
    if (currentBook != null) allBooks[currentBook].mask = mask
    return
  }
  if (currentBook != null)
    Object.assign(allBooks[currentBook], {
      people,
      roles,
      bookName,
      merchants,
      projects,
      trash,
      logs,
      simpleMode,
      active,
      book,
      mask,
    })
}
function selectLedger(i) {
  saveLedger()
  currentBook = i
  ;({ people, roles, bookName, merchants, projects, trash, logs, simpleMode, active, book, mask } =
    allBooks[i])
  if (onlineMode) projectPending()
  month = ym(today)
  filter = {}
  reportType = 0
  historyStack = []
  calDate = today
  trendDay = today
}
function seed() {
  currentBook = null
  serial = 0
  allBooks = [newLedger('生意账本', true), newLedger('默认账本')]
  selectLedger(0)
}
function logOp(s) {
  logs.unshift(people[active] + ' · ' + s)
}
const logEvent = logOp
let calDate = today,
  trendDay = today
if(!onlineMode)seed()
