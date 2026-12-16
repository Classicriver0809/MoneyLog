// The session starts in memory. Saving is opt-in, per browser and per origin.
const localKey = 'moneylog.trial.v1'
let remembered = false,
  prior = null,
  localError = ''
function validateState(s) {
  const label = (v) => typeof v === 'string' && v.length > 0 && v.length <= 40 && !/[<>"&]/.test(v)
  const index = (v, a) => Number.isInteger(v) && v >= 0 && v < a.length
  if (
    !s ||
    s.version !== 1 ||
    !Array.isArray(s.books) ||
    !index(s.current, s.books) ||
    !Number.isSafeInteger(s.serial) ||
    s.serial < 0 ||
    !Array.isArray(s.budgets)
  )
    return false
  if (
    !s.budgets.every(
      (t) =>
        Array.isArray(t) &&
        /^[0-9]+\|\d{4}-\d{2}\|[01]$/.test(t[0]) &&
        Number.isSafeInteger(t[1]) &&
        t[1] > 0,
    )
  )
    return false
  return s.books.every((b) => {
    if (
      b.closings != null &&
      (!Array.isArray(b.closings) ||
        !b.closings.every(
          (l) =>
            typeof l.title === 'string' &&
            [l.from, l.to].every((d) => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d)) &&
            l.from <= l.to,
        ))
    )
      return false
    if (
      !label(b.bookName) ||
      !['people', 'roles', 'merchants', 'projects'].every((k) => Array.isArray(b[k]) && b[k].every(label)) ||
      !index(b.active, b.people) ||
      b.people.length !== b.roles.length ||
      !b.roles.every((r) => stRoles.includes(r)) ||
      b.roles[0] !== '管理员'
    )
      return false
    if (
      !Array.isArray(b.logs) ||
      !b.logs.every((t) => typeof t === 'string') ||
      !Array.isArray(b.book) ||
      !Array.isArray(b.trash)
    )
      return false
    return [...b.book, ...b.trash].every(
      (x) =>
        x &&
        Number.isSafeInteger(x.id) &&
        x.id > 0 &&
        x.id <= s.serial &&
        typeof x.d === 'string' &&
        /^\d{4}-\d{2}-\d{2}$/.test(x.d) &&
        Number.isSafeInteger(x.n) &&
        index(x.t, types) &&
        cats[x.t].includes(x.c) &&
        index(x.p, b.people) &&
        index(x.a, accts) &&
        index(x.b, accts) &&
        index(x.m, b.merchants) &&
        index(x.j, b.projects) &&
        typeof x.note === 'string' &&
        !x.photo,
    )
  })
}
function loadMemory() {
  try {
    prior = localStorage.getItem(localKey)
    if (!prior) return
    const s = JSON.parse(prior)
    if (!validateState(s)) throw new Error()
    currentBook = null
    allBooks = s.books
    serial = s.serial
    selectLedger(s.current)
    for (const [k, n] of s.budgets) rpBudgets.set(k, n)
    remembered = true
  } catch {
    if (prior) localError = '本机数据读取失败，已保留原记录。当前为临时演示。'
  }
}
function saveMemory() {
  try {
    if (localStorage.getItem(localKey) !== prior) throw new Error('conflict')
    saveLedger()
    const json = JSON.stringify(
      { version: 1, books: allBooks, current: currentBook, serial, budgets: [...rpBudgets] },
      (k, v) => (k === 'photo' ? undefined : v),
    )
    if (prior !== json) localStorage.setItem(localKey, json)
    prior = json
    remembered = true
    localError = ''
  } catch (e) {
    remembered = false
    localError =
      e.message === 'conflict'
        ? '其他页面已更新账本，本页停止保存。请先导出本页修改再刷新。'
        : '本机保存失败，请先导出需要保留的流水。'
    toast(localError)
  }
}
function storageButton() {
  return stList(
    stNav(
      'local',
      'book',
      '本机保存',
      localError || (remembered ? '已开启 · 不含附件' : '未开启 · 刷新后还原'),
    ),
  )
}
function action(cmd) {
  if (onlineMode) return remoteAction(cmd)
  if (cmd === 'local') {
    if (!stIsAdmin()) return toast('请先切换至管理员')
    if (localError) return show(sheetTitle('本机保存') + '<p class="hint">' + esc(localError) + '</p>')
    return ask(
      remembered ? '关闭本机保存？' : '在本机保留试记？',
      remembered
        ? '将清除此浏览器保存的全部试记。本页仍可查看，刷新后还原。'
        : '全部演示账本和预算会保存在此浏览器中，不含附件。数据未加密，清除浏览器数据会丢失。请仅使用虚构数据。',
      remembered ? 'localOff' : 'localOn',
    )
  }
  if (cmd === 'localOn' || cmd === 'localOff') {
    if (!stIsAdmin()) return
    if (cmd === 'localOn') saveMemory()
    else
      try {
        if (localStorage.getItem(localKey) !== prior) throw new Error()
        localStorage.removeItem(localKey)
        remembered = false
        prior = null
      } catch {
        return toast('其他页面已更改或浏览器禁止修改，请刷新核对')
      }
    closeSheet()
    paint()
    return
  }
  dispatch(cmd)
  if (
    remembered &&
    /^(save|remove|make|ledger|restore|renameSave|setCreate|setSave|setUse|setRestore|setMode|mask|rp-set|sealSet|unseal)(:|$)/.test(
      cmd,
    )
  )
    saveMemory()
}
if (onlineMode) void bootRemote()
else {
  loadMemory()
  paint()
  if (localError) toast(localError)
}
