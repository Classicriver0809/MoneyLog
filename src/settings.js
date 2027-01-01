const stRoles = ['管理员', '成员', '合伙人', '财务']
const stNotes = [
  '管理账本、成员、预算和回收站，操作及导出全部流水',
  '查看全部流水，只能以本人身份记账、修改、删除和退款',
  '只读，可查看账本流水和统计',
  '操作及导出全部流水，不能改动成员、预算或基础资料',
]
const stRoleFor = (p) => (roles[p] === '只读' ? '合伙人' : roles[p])
const stIsAdmin = () => stRoleFor(active) === '管理员'
const stManageAll = () => stIsAdmin() || stRoleFor(active) === '财务'
const stEnabled = (p) => !onlineMode || allBooks[currentBook].enabled[p]
const stMemberCount = () => people.filter((_, i) => stEnabled(i)).length
const stCanEdit = (p) => stIsAdmin() && (!onlineMode || (p > 0 && p !== active && !!people[p]))
const stDeny = (message) => {
  toast(message)
  return false
}
const stAdminOnly = new Set([
  'setInvite',
  'setCreate',
  'setEditNow',
  'setEdit',
  'setSave',
  'setRestore',
  'setMode',
  'rp-edit',
  'rp-set',
  'rename',
  'renameSave',
  'reset',
  'restore',
])
const stChanges = new Set(['edit', 'delete', 'remove', 'trRefund'])
// Only the demo lets users switch identities and create local members.
function canAct(k, v, i, x) {
  if (onlineMode && ['setUse', 'setCreate', 'setEditNow', 'setSave'].includes(k)) return false
  if (stIsAdmin()) return true
  const target = k === 'go' || k === 'tab' ? v : ''
  if (stAdminOnly.has(k) || target === '流水回收站' || ((k === 'create' || k === 'make') && v !== '账本'))
    return stDeny('此操作仅限管理员')
  if (target === '数据导出' || k === 'rp-reportout' || k === 'rp-save')
    return stManageAll() || stDeny('只有管理员和财务可以导出')
  if (k === 'new' || k === 'trCopy' || k === 'save' || stChanges.has(k)) {
    if (stManageAll()) return true
    if (stRoleFor(active) !== '成员') return stDeny('当前角色只能查看流水和统计')
    if (stChanges.has(k) && (!x || x.p !== active)) return stDeny('成员只能操作自己记录的流水')
  }
  return true
}
function canSaveTransaction(x) {
  if (!x || !Number.isInteger(x.p) || x.p < 0 || x.p >= people.length) return stDeny('请选择有效的记账人')
  if (stManageAll()) return true
  if (stRoleFor(active) !== '成员') return stDeny('当前角色只能查看流水和统计')
  if (x.p !== active) return stDeny('成员只能以本人身份记账')
  if (x.id != null && !book.some((y) => y.id === x.id && y.p === active))
    return stDeny('成员只能修改自己记录的流水')
  if (x.refId != null && !book.some((y) => y.id === x.refId && y.p === active))
    return stDeny('成员只能为自己记录的支出退款')
  return true
}
const stPage = (content) => '<div class="st-page">' + content + '</div>'
const stList = (content) => '<section class="st-list">' + content + '</section>'
const stHead = (t, outer = false) => '<div class="st-heading' + (outer ? ' st-out' : '') + '">' + t + '</div>'
const stDesc = (t) => '<p class="st-hint">' + t + '</p>'
const stName = (name, desc = '') =>
  '<div class="grow">' + name + (desc ? '<small>' + desc + '</small>' : '') + '</div>'
const stNav = (dest, ic, name, desc = '', after = '') =>
  btn(dest, (ic ? icon(ic, 19, 1.55) : '') + stName(name, desc) + after + icon('right', 15), 'st-row')
const stTile = (dest, ic, name, desc) =>
  btn(dest, '<span>' + icon(ic, 19, 1.55) + name + '</span><small>' + desc + '</small>', 'st-tile')
const stAvatar = (p) =>
  p < 2 ? avatar(p, 36) : '<span class="st-id">' + esc(people[p].slice(0, 1)) + '</span>'
const stPill = (t) => '<span class="st-pill">' + t + '</span>'
const stFooter = (a, t) => '<div class="st-footer">' + btn(a, t, 'st-primary') + '</div>'
const stShow = (title, text) => show('<div class="st-sheet">' + sheetTitle(title) + text + '</div>')
const stRoleSelect = (r) =>
  '<label class="st-form">角色权限<select aria-label="角色权限" id="stRole">' +
  options(stRoles, stRoles.includes(r) ? stRoles.indexOf(r) : 2) +
  '</select></label>'
function settings() {
  return stPage(
    btn(
      'go:成员',
      stAvatar(active) +
        '<div class="grow"><strong>' +
        esc(people[active]) +
        '</strong><small>' +
        esc(bookName) +
        ' · ' +
        esc(stRoleFor(active)) +
        '</small></div>' +
        stPill(onlineMode ? '成员管理' : '切换记账人'),
      'st-banner',
    ) +
      '<div class="st-grid">' +
      stTile('go:成员', 'members', '成员与角色管理', stMemberCount() + ' 人一起记账') +
      stTile('go:账户', 'wallet', '账户管理', accts.length + ' 个记账账户') +
      stTile(
        'go:流水回收站',
        'del',
        '流水回收站',
        !stIsAdmin()
          ? '仅管理员可操作'
          : trash.length
            ? '可恢复 ' + trash.length + ' 笔已删流水'
            : '可恢复历史删除流水',
      ) +
      stTile('go:操作日志', 'calendar', '操作日志', '查看账本操作记录') +
      stTile('go:封账', 'book', '封账', '保护已结算流水') +
      stTile(
        'go:数据导出',
        'export',
        '数据导出',
        stManageAll() ? '导出流水和报表数据' : '仅管理员和财务可用',
      ) +
      '</div>' +
      stList(
        stHead('基础功能') +
          stNav('go:记账日历', 'calendar', '记账日历') +
          stNav('go:记账设置', 'pencil', '记账设置') +
          stNav('go:分类标签', 'list', '分类标签') +
          stNav('go:流水', 'search', '超级流水') +
          stNav('go:报表', 'pie', '图表分析') +
          stNav('go:预算', 'budget', '预算中心') +
          stNav('go:商家', 'bag', '商家管理') +
          stNav('go:项目', 'book', '项目管理'),
      ) +
      (onlineMode
        ? accountSettings() +
          (isMobile && window.moneylogCheckUpdates
            ? stList(stNav('appAbout', 'book', '关于 MoneyLog', window.moneylogVersion || '检查更新'))
            : '')
        : storageButton() +
          (stIsAdmin() ? stList(btn('reset', '还原演示数据', 'st-slim')) : '') +
          stDesc('演示模式刷新还原，开启本机保存后可保留试记。请勿填写真实的财务或身份信息。')),
  )
}
function stPerson(p, detail) {
  const tag = !stEnabled(p) ? '已停用' : active === p ? (onlineMode ? '本人' : '当前记账人') : ''
  return btn(
    'setPerson:' + p,
    stAvatar(p) +
      stName(esc(people[p]) + (tag ? '<span class="st-tag">' + tag + '</span>' : ''), detail) +
      icon('right', 15),
    'st-row',
  )
}
function members() {
  const counts = people.map(() => 0)
  for (const x of monthly()) counts[x.p]++
  const entries = people.map((_, i) => stPerson(i, esc(stRoleFor(i)) + ' · 本月 ' + counts[i] + ' 笔'))
  const heading = stList(
    stNav('go:角色管理', 'members', '成员角色', stIsAdmin() ? '查看角色和分配成员' : '查看角色权限'),
  )
  if (onlineMode) {
    const enabled = entries.filter((_, i) => stEnabled(i))
    const disabled = entries.filter((_, i) => !stEnabled(i))
    return stPage(
      heading +
        stHead('已加入成员（' + enabled.length + '）', true) +
        stList(enabled.join('')) +
        (disabled.length
          ? stHead('已停用（' + disabled.length + '）', true) + stList(disabled.join(''))
          : '') +
        stDesc(
          stIsAdmin()
            ? '点选成员可查看流水、调整角色或停用访问。账本主人和本人权限不能修改。'
            : '点选任意成员可查看当月流水。成员只能修改自己记录的流水。',
        ) +
        (stIsAdmin() ? stFooter('setInvite', '邀请成员') : ''),
    )
  }
  return stPage(
    heading +
      stHead('已加入成员（' + people.length + '）', true) +
      stList(entries.join('')) +
      stDesc(
        '点击成员可切换记账人或查看当月流水。此处仅预览角色权限，任何人都能切换身份，未接入真实账号授权。',
      ) +
      (stIsAdmin()
        ? '<div class="st-footer">' +
          btn('setEditNow', icon('pencil', 18) + '成员编辑', 'st-aux') +
          btn('setInvite', '邀请或新建成员', 'st-primary') +
          '</div>'
        : ''),
  )
}
function stRolePage() {
  return stPage(
    stRoles
      .map((role, i) => {
        let list = people
          .map((name, p) => (stRoleFor(p) === role ? stPerson(p, p === 0 ? '账本主人' : '') : ''))
          .join('')
        return stList(
          stHead(role) +
            '<p class="st-hint">' +
            stNotes[i] +
            '</p>' +
            (list || '<p class="st-hint">暂无成员</p>'),
        )
      })
      .join('') +
      stDesc(
        onlineMode
          ? '权限按账本单独设置。成员停用后无法访问此账本，历史流水仍会保留。'
          : '仅供预览，界面会按当前角色限制操作。身份可自由切换，未接入真实账号授权。',
      ) +
      (stIsAdmin() ? stFooter('setInvite', onlineMode ? '邀请成员' : '新建成员') : ''),
  )
}
function stProfile(i) {
  const list = monthly().filter((x) => x.p === i)
  stShow(
    '成员详情',
    '<div class="st-book">' +
      stAvatar(i) +
      stName(
        esc(people[i]),
        esc(stRoleFor(i)) + (i === 0 ? ' · 账本主人' : '') + (stEnabled(i) ? '' : ' · 已停用'),
      ) +
      '</div>' +
      summary(list) +
      stNav('setFlows:' + i, 'list', '查看流水', monthText(month) + ' · ' + list.length + ' 笔') +
      (stCanEdit(i)
        ? stNav(
            'setEdit:' + i,
            'pencil',
            '编辑成员',
            onlineMode ? '设置角色和访问权限' : i === 0 ? '修改名称' : '修改名称或角色',
          )
        : '') +
      (onlineMode
        ? ''
        : active !== i
          ? btn('setUse:' + i, '切换为此记账人', 'st-primary wide')
          : '<p class="st-note">当前记账人</p>'),
  )
}
function stInvite() {
  if (!stIsAdmin()) return
  stShow(
    onlineMode ? '邀请成员' : '邀请或创建成员',
    '<div class="st-book">' +
      badge('book', 0) +
      '<div><b>' +
      esc(bookName) +
      '</b><small>账本主人　' +
      esc(people[0]) +
      ' · ' +
      stMemberCount() +
      ' 人一起记账</small></div></div>' +
      '<div class="st-choice">' +
      stRoleSelect('成员') +
      '<small>为新成员指定角色</small></div>' +
      (onlineMode
        ? '<p class="st-note">邀请码 24 小时内有效，仅限一人使用。请私下发送给对方。</p>' +
          btn('newInvite', '生成一次性邀请码', 'st-primary wide') +
          stNav('revokeAsk', 'del', '撤销未使用的邀请', '已加入的成员不受影响')
        : '<label class="st-form">成员名称<input id="stName" maxlength="10" placeholder="输入演示昵称" autocomplete="off"></label>' +
          '<p class="st-note">只创建本地演示成员，不发送邀请。昵称限 1 至 10 位汉字、英文字母或数字。</p>' +
          btn('setCreate', icon('plus', 17) + ' 创建新成员', 'st-primary wide')),
  )
}
function stEdit(i) {
  if (!stCanEdit(i)) return
  if (onlineMode) {
    return stShow(
      '编辑成员',
      '<div class="st-book">' +
        stAvatar(i) +
        stName(esc(people[i])) +
        '</div>' +
        stRoleSelect(stRoleFor(i)) +
        '<label class="st-form">账本访问<select aria-label="账本访问" id="memberEnabled">' +
        options(['停用', '启用'], stEnabled(i) ? 1 : 0) +
        '</select></label>' +
        '<p class="st-note">停用后，该成员将无法访问此账本。历史流水仍会保留，之后可重新启用。</p>' +
        btn('updateMember:' + i, '保存', 'st-primary wide'),
    )
  }
  stShow(
    '编辑成员',
    '<label class="st-form">成员名称<input id="stName" maxlength="10" value="' +
      esc(people[i]) +
      '" autocomplete="off"></label>' +
      (i === 0 ? '<div class="st-form">账本主人<span>管理员</span></div>' : stRoleSelect(stRoleFor(i))) +
      '<p class="st-note">昵称限 1 至 10 位汉字、英文字母或数字。修改昵称会同步更新该成员的历史流水。</p>' +
      btn('setSave:' + i, '保存', 'st-primary wide'),
  )
}
function stSavePerson(i) {
  const create = i === -1,
    name = $('stName').value.trim(),
    role = i === 0 ? '管理员' : stRoles[Number($('stRole')?.value)]
  if (!/^[A-Za-z0-9\u4e00-\u9fff]{1,10}$/.test(name)) return toast('请填写 1 至 10 位汉字、字母或数字')
  if (people.some((n, p) => n === name && p !== i)) return toast('此名称已存在，请换一个')
  if (!role) return toast('请选择角色')
  const prev = people[i]
  if (create) {
    people.push(name)
    roles.push(role)
  } else {
    people[i] = name
    roles[i] = role
  }
  logEvent(create ? '新增成员 ' + name + ' · ' + role : '编辑成员 ' + prev + ' → ' + name + ' · ' + role)
  closeSheet()
  paint()
  toast(create ? '已创建演示成员' : '已保存成员设置')
}
function stTrash() {
  return stPage(
    stHead('已删除流水（' + trash.length + '）', true) +
      stList(
        trash.length
          ? trash
              .map(
                (x, i) =>
                  '<div class="st-row">' +
                  badge(x.t === 1 ? 'cash' : 'list', x.t === 1 ? 0 : 2) +
                  stName(esc(x.c) + '　' + money(x.n), esc(x.d) + ' · ' + esc(people[x.p])) +
                  btn('setRestore:' + i, '恢复', 'st-pill') +
                  '</div>',
              )
              .join('')
          : empty('回收站空空的'),
      ) +
      stDesc('恢复后，原流水将重新计入账户余额和收支统计。'),
  )
}
function stLogs() {
  return stPage(
    stHead(onlineMode ? '账本操作记录' : '本次账本操作记录', true) +
      stList(
        logs.length
          ? logs.map((t) => '<div class="st-log">' + esc(t) + '</div>').join('')
          : empty('暂无操作记录'),
      ),
  )
}
function stCheck(on) {
  return '<span class="st-choose' + (on ? ' on' : '') + '">' + (on ? icon('tick', 15, 2.5) : '') + '</span>'
}
function stPrefs() {
  return stPage(
    stHead('记一笔设置', true) +
      stList(
        btn('setMode:0', stName('标准模式', '支持收入、支出和转账') + stCheck(!simpleMode), 'st-row') +
          btn('setMode:1', stName('简单模式', '新建时只显示收入和支出') + stCheck(simpleMode), 'st-row'),
      ) +
      stHead('账本设置', true) +
      stList(
        (stIsAdmin() ? stNav('rename', 'book', '账本名称', esc(bookName)) : '') +
          stNav('go:分类标签', 'list', '分类标签', '查看分类、商家和项目') +
          stNav('go:账户', 'wallet', '记账账户') +
          stNav('go:成员', 'members', '成员与角色管理'),
      ) +
      stDesc('切换模式只影响新建流水，不改变已记录的转账。'),
  )
}
function stTags() {
  return stPage(
    stList(stNav('go:商家', 'bag', '商家') + stNav('go:项目', 'book', '项目')) +
      [0, 1]
        .map((t) =>
          stList(
            stHead(types[t] + '分类') +
              '<div class="st-tags">' +
              cats[t].map((c, i) => btn('setCat' + t + ':' + i, esc(c))).join('') +
              '</div>',
          ),
        )
        .join('') +
      stDesc('点击分类查看该分类的当月流水。'),
  )
}
const settingsViews = {
  封账: () => closeList(),
  角色管理: stRolePage,
  流水回收站: stTrash,
  操作日志: stLogs,
  记账设置: stPrefs,
  分类标签: stTags,
}
function settingsAction(k, v, i, x) {
  switch (k) {
    case 'appAbout':
      stShow(
        '关于 MoneyLog',
        stDesc('安卓客户端' + (window.moneylogVersion ? ' · ' + esc(window.moneylogVersion) : '')) +
          btn('appUpdate', '检查更新', 'st-primary wide'),
      )
      break
    case 'appUpdate':
      window.moneylogCheckUpdates?.(apiBase)
      break
    case 'setPerson':
      stProfile(i)
      break
    case 'setFlows':
      closeSheet()
      flow({ p: i })
      break
    case 'setInvite':
      stInvite()
      break
    case 'setCreate':
      stSavePerson(-1)
      break
    case 'setEditNow':
      stShow(
        '选择要编辑的成员',
        people.map((name, p) => stNav('setEdit:' + p, 'members', esc(name), esc(stRoleFor(p)))).join(''),
      )
      break
    case 'setEdit':
      stEdit(i)
      break
    case 'setSave':
      stSavePerson(i)
      break
    case 'setUse':
      active = i
      closeSheet()
      paint()
      toast('当前记账人已切换为' + people[i])
      break
    case 'setRestore': {
      const item = trash[i]
      if (item?.refId) {
        let ref = book.find((x) => x.id === item.refId)
        if (
          !ref ||
          ref.t !== 0 ||
          ref.n + book.filter((x) => x.refId === ref.id).reduce((s, x) => s + x.n, 0) + item.n < 0
        ) {
          toast('请先恢复原支出或核对可退款金额')
          break
        }
      }
      if (!item || book.some((x) => x.id === item.id)) {
        toast('已恢复或记录不存在')
        break
      }
      book.push(item)
      trash.splice(i, 1)
      logEvent('恢复流水 ' + item.c + ' ' + money(item.n) + ' 元')
      paint()
      toast('已恢复原流水')
      break
    }
    case 'setMode':
      simpleMode = !!i
      logEvent('切换至' + (simpleMode ? '简单' : '标准') + '模式')
      paint()
      break
    case 'setCat0':
    case 'setCat1': {
      let t = Number(k.slice(-1))
      flow({ c: cats[t][i], t })
      break
    }
    default:
      return false
  }
  return true
}
