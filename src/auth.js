// Authentication never shares the local trial's state, forms or action router.
function renderAuth(mode, message = '') {
  rememberAuthPage(mode)
  const copy = {
    offline: [
      '离线解锁',
      '用上次登录的账号和密码查看这台设备上的近 10 天流水。解锁时不会发送密码。',
      '解锁本机账本',
    ],
    loading: ['正在连接账本', '请稍候…', ''],
    error: ['暂时无法连接', '请检查网络并确认账本服务已启动。', '重新连接'],
    server: ['连接你的服务器', '请使用账本管理员提供的 HTTPS 地址。', '连接服务器'],
    initialize: ['等待管理员建账', '首次建账仅限私有连接。请由服务器管理员在电脑上通过 SSH 初始化，完成后再登录。', '重新检查'],
    setup: ['创建第一个账本', '你将成为管理员，稍后可以邀请其他人一起记账。', '创建账本并登录'],
    login: ['登录账本', '使用你在这台服务器上的账号登录。', '登录'],
    join: ['加入共享账本', '首次加入请填写邀请码和新账号信息。已有账号可登录后加入。', '注册并加入'],
  }
  const [title, description, submitLabel] = copy[mode]
  const creating = mode === 'setup' || mode === 'join'
  const field = (name, label, placeholder, max, autocomplete = 'off', type = 'text') => {
    const visibility =
      type === 'password'
        ? '<button type="button" class="au-visibility" aria-label="显示' +
          label +
          '" aria-pressed="false">' +
          icon('eye', 18) +
          '</button>'
        : ''
    return (
      '<div class="au-field"><label for="au-' +
      name +
      '">' +
      label +
      '</label>' +
      '<div class="au-input"><input id="au-' +
      name +
      '" name="' +
      name +
      '" type="' +
      type +
      '" autocomplete="' +
      autocomplete +
      '" placeholder="' +
      placeholder +
      '" maxlength="' +
      max +
      '" autocapitalize="none" spellcheck="false" autocorrect="off" required>' +
      visibility +
      '</div></div>'
    )
  }
  const fields = []
  if (mode === 'server')
    fields.push(field('server', '服务器地址', 'https://money.example.com', 255, 'url', 'url'))
  if (mode === 'setup') fields.push(field('bookName', '账本名称', '例如，生意账本', 14))
  if (mode === 'join') fields.push(field('code', '一次性邀请码', '粘贴管理员发来的邀请码', 256))
  if (creating) fields.push(field('name', '显示名称', '其他成员会看到这个名字', 10, 'nickname'))
  if (creating || mode === 'login' || mode === 'offline') {
    fields.push(
      field('username', '账号', creating ? '3–32 位字母、数字或下划线' : '输入账号', 32, 'username'),
    )
    fields.push(
      field(
        'password',
        '密码',
        creating ? '至少 10 个字符' : '输入密码',
        128,
        creating ? 'new-password' : 'current-password',
        'password',
      ),
    )
    if (creating) fields.push(field('confirm', '确认密码', '再次输入密码', 128, 'new-password', 'password'))
  }

  const changeMode = (key, label) =>
    '<button type="button" data-auth-mode="' + key + '" class="au-link">' + label + '</button>'
  const actions = []
  if (mode === 'offline') actions.push(changeMode('reconnect', '重新连接服务器'))
  if (mode === 'login') actions.push(changeMode('join', '用邀请码加入'))
  if (mode === 'join') actions.push(changeMode('login', '已有账号，去登录'))
  if (mode !== 'loading') {
    actions.push('<a class="au-link" href="' + (isMobile ? '?demo=1' : '/demo') + '">体验演示账本</a>')
  }
  const endpoint =
    isMobile && mode !== 'server' && mode !== 'loading'
      ? '<div class="au-endpoint"><span>' +
        esc(apiBase) +
        '</span>' +
        changeMode('server', '更换服务器') +
        '</div>'
      : ''

  closeSheet()
  $('header').innerHTML = ''
  $('nav').innerHTML = ''
  main.innerHTML =
    '<section class="au-page au-' +
    mode +
    '">' +
    '<div class="au-brand"><span>' +
    icon('book', 25, 1.7) +
    'MoneyLog</span></div>' +
    '<div class="au-body"><h1>' +
    title +
    '</h1><p class="au-lead">' +
    description +
    '</p>' +
    endpoint +
    '<form id="au-form" novalidate>' +
    fields.join('') +
    '<p class="au-warning" id="au-warning" role="alert">' +
    esc(message) +
    '</p>' +
    (submitLabel
      ? '<button class="au-submit" type="submit">' + submitLabel + '</button>'
      : '<div class="au-progress" role="status" aria-label="正在连接"></div>') +
    '</form><div class="au-actions">' +
    actions.join('') +
    '</div>' +
    (mode === 'loading' ? '' : pwaInstallButton()) +
    '</div></section>'
  main.scrollTop = 0
  const authForm = $('au-form')
  const value = (key) => authForm.elements.namedItem(key)
  const warning = $('au-warning')
  let busy = false
  if (mode === 'server') value('server').value = apiBase || ''
  if (mode === 'setup') value('bookName').value = '生意账本'
  main.querySelectorAll('[data-auth-mode]').forEach((button) => {
    button.onclick = () => {
      if (busy) return
      if (button.dataset.authMode === 'reconnect') return bootRemote(15000)
      renderAuth(button.dataset.authMode)
    }
  })
  authForm.querySelectorAll('.au-visibility').forEach((button) => {
    button.onclick = () => {
      const entry = button.previousElementSibling
      const reveal = entry.type === 'password'
      entry.type = reveal ? 'text' : 'password'
      button.setAttribute('aria-label', (reveal ? '隐藏' : '显示') + entry.labels[0].textContent)
      button.setAttribute('aria-pressed', String(reveal))
      button.innerHTML = icon(reveal ? 'hide' : 'eye', 18)
    }
  })
  const fail = (text, name) => {
    warning.textContent = text
    if (name) value(name).focus()
    warning.scrollIntoView({ block: 'nearest' })
  }
  authForm.onsubmit = async (event) => {
    event.preventDefault()
    if (busy || !submitLabel) return
    const body = {}
    for (const [key, raw] of new FormData(authForm)) {
      body[key] = key === 'password' || key === 'confirm' ? raw : raw.trim()
      if (!body[key]) return fail('请填写' + value(key).labels[0].textContent, key)
    }
    if (mode === 'server') {
      let origin
      try {
        const target = new URL(body.server)
        if (
          target.protocol !== 'https:' ||
          target.username ||
          target.password ||
          target.pathname !== '/' ||
          target.search ||
          target.hash
        )
          throw new Error()
        origin = target.origin
      } catch {
        return fail('请输入以 https:// 开头的服务器地址，不含路径或参数。', 'server')
      }
      body.server = origin
    }
    if (mode === 'setup' && !/^[A-Za-z0-9\u4e00-\u9fff]{1,14}$/.test(body.bookName))
      return fail('账本名称限 1 至 14 个汉字、字母或数字。', 'bookName')
    if (creating && !/^[A-Za-z0-9\u4e00-\u9fff]{1,10}$/.test(body.name))
      return fail('显示名称限 1 至 10 个汉字、字母或数字。', 'name')
    if ((creating || mode === 'login') && !/^[a-zA-Z0-9_]{3,32}$/.test(body.username))
      return fail('账号须为 3 至 32 位字母、数字或下划线。', 'username')
    if (creating && (body.password.length < 10 || body.password.length > 128))
      return fail('密码须为 10 至 128 个字符。', 'password')
    if (creating && body.password !== body.confirm) return fail('两次输入的密码不一致。', 'confirm')
    delete body.confirm
    const submit = authForm.querySelector('.au-submit')
    busy = true
    warning.textContent = ''
    submit.disabled = true
    submit.textContent = mode === 'server' || mode === 'error' || mode === 'initialize' ? '正在连接…' : '正在提交…'
    try {
      if (mode === 'offline') return await unlockOffline(body)
      if (mode === 'server') await setServerBase(body.server)
      if (mode === 'server' || mode === 'error' || mode === 'initialize') await bootRemote(15000)
      else {
        const result = await remoteRequest('/api/' + mode, body)
        try {
          await acceptSession(result, body.password)
        } catch (err) {
          startupFailed(err)
        }
      }
    } catch (err) {
      if (mode === 'login' && !err.status && (await hasOfflineCopy()))
        return renderAuth('offline', '连接失败，请再次输入账号和密码解锁本机账本')
      if (authForm.isConnected) fail(err.message || '操作未完成，请重试。')
      else renderAuth('error', err.message)
    } finally {
      busy = false
      submit.disabled = false
      submit.textContent = submitLabel
    }
  }
}
