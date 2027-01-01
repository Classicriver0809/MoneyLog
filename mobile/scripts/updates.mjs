import { App } from '@capacitor/app'
import { registerPlugin } from '@capacitor/core'

const updater = registerPlugin('MoneyLogUpdate')

export async function latestBuild(origin, request = fetch) {
  if (!origin.startsWith('https://') || new URL(origin).origin !== origin) throw Error('服务器地址无效')
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 15000)
  try {
    const response = await request(origin + '/updates/android', {
      credentials: 'omit',
      redirect: 'error',
      cache: 'no-store',
      signal: controller.signal,
    })
    if (response.status === 503) throw Error('服务器暂时无法提供安装包，请稍后重试。')
    if (!response.ok) throw Error('无法检查更新（HTTP ' + response.status + '）。')
    const { versionCode, version, size, sha256, notes, preparing } = await response.json()
    if (
      !Number.isInteger(versionCode) || versionCode <= 0 || versionCode > 2100000000 ||
      !Number.isInteger(size) || size <= 0 || size > 64 * 1024 * 1024 ||
      typeof sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(sha256) ||
      typeof version !== 'string' || !/^\d+\.\d+\.\d+-build\.\d+$/.test(version) ||
      typeof notes !== 'string'
    ) throw Error('更新信息不完整')
    return { versionCode, version, size, sha256, notes: notes.slice(0, 2000), ...(preparing === true && { preparing }) }
  } catch (error) {
    if (controller.signal.aborted) throw Error('检查更新超时，请稍后重试。')
    if (error instanceof TypeError) throw Error('无法连接更新服务器，请检查网络。')
    throw error
  } finally {
    clearTimeout(timer)
  }
}

function updateDialog() {
  const panel = document.createElement('dialog')
  panel.className = 'pwa-steps apk-update'
  panel.setAttribute('aria-labelledby', 'apk-title')
  panel.innerHTML = `<h2 id="apk-title"></h2><p class="apk-version"></p>
    <section class="apk-transfer" hidden>
      <div><strong role="status"></strong><b></b></div>
      <progress aria-label="安装包下载进度"></progress>
      <div><span></span><time></time></div>
    </section>
    <p class="pwa-note" role="status"></p><div class="apk-actions"></div>`
  const actions = panel.querySelector('.apk-actions')
  const meter = panel.querySelector('.apk-transfer')
  const note = panel.querySelector('.pwa-note')
  function button(label, run) {
    const b = document.createElement('button')
    b.type = 'button'
    b.textContent = label
    b.className = actions.childElementCount ? 'pwa-install' : 'act wide'
    b.onclick = run
    actions.append(b)
  }
  function show(title, version, content) {
    panel.querySelector('h2').textContent = title
    panel.querySelector('.apk-version').textContent = version
    meter.hidden = true
    note.hidden = !content
    note.textContent = content
    actions.replaceChildren()
  }
  function progress({ phase, received, total, changed }) {
    const waiting = Math.max(0, Math.floor((Date.now() - changed) / 1000))
    const verifying = phase === 'verifying'
    const label = verifying ? '正在校验安装包' : received ? '正在下载' : '正在连接服务器'
    meter.hidden = false
    const status = meter.querySelector('strong')
    if (status.textContent !== label) status.textContent = label
    const bar = meter.querySelector('progress')
    bar.max = total
    if (received) bar.value = received
    else bar.removeAttribute('value')
    meter.querySelector('b').textContent = received ? Math.floor(received * 100 / total) + '%' : ''
    meter.querySelector('span').textContent = (received / 1048576).toFixed(2) + ' / ' + (total / 1048576).toFixed(2) + ' MB'
    meter.querySelector('time').textContent = verifying || waiting < 3 ? '' : '已等待 ' + waiting + ' 秒'
  }
  panel.onclose = () => panel.remove()
  document.body.append(panel)
  panel.showModal()
  return { panel, show, progress, button, close: () => panel.close() }
}

function notice(text) {
  document.querySelector('.apk-notice')?.remove()
  const banner = document.createElement('div')
  banner.className = 'apk-notice'
  banner.setAttribute('role', 'status')
  banner.textContent = text
  document.body.append(banner)
  setTimeout(() => banner.remove(), 5500)
}

export function updatePolicy(origin, storage, today) {
  const key = 'moneylog.update.' + origin
  const read = (suffix) => {
    try { return storage.getItem(key + suffix) } catch { return null }
  }
  const write = (suffix, value) => {
    try { storage.setItem(key + suffix, value) } catch {}
  }
  return {
    due: read('.day') !== today,
    checked: () => write('.day', today),
    skip: (code) => write('.skip', String(code)),
    offer: (code, current, manual) => code > current && (manual || read('.skip') !== String(code)),
  }
}

export function enableUpdates({ app = App, updater: native = updater } = {}) {
  let checking = false, task
  async function currentInfo() {
    const info = await app.getInfo()
    if (!/^[0-9]+$/.test(info.build)) throw Error('无法读取当前版本')
    window.moneylogVersion = info.version
    return info
  }
  currentInfo().then(async (info) => {
    const key = 'moneylog.android.lastBuild'
    const previous = Number(window.localStorage.getItem(key))
    window.localStorage.setItem(key, info.build)
    // Older clients did not persist their build. Ask Android on the first launch.
    if (previous ? Number(info.build) > previous : (await native.installInfo()).upgraded) {
      notice('已更新至 MoneyLog ' + info.version)
    }
  }).catch(() => {})

  function start(origin, release, current, dialog) {
    const { size, sha256, versionCode } = release
    const title = '新版本 ' + release.version
    const state = { phase: 'connecting', received: 0, total: size, changed: Date.now() }
    let view = dialog, installing = false, cancelled = false, failure
    function paint() {
      if (view.panel.open) view.progress(state)
    }
    function render() {
      const { panel, show, button, close } = view
      if (!panel.open) return
      if (failure) {
        show(failure.code === 'VERIFY_FAILED' ? '校验失败' : '下载失败', current, failure.message || '请检查网络后重试。')
        if (['STALE', 'VERIFY_FAILED', 'HTTP'].includes(failure.code)) {
          button('重新检查更新', () => { close(); void check(origin, true) })
        } else button('重试', () => start(origin, release, current, view))
        button('关闭', close)
      } else if (state.phase === 'ready') {
        show(title, current, state.message || '下载完成，安装包校验已通过。')
        if (!installing) button('继续安装', install)
        button('关闭', () => {
          if (!installing) task = null
          close()
        })
      } else {
        show(title, current, '')
        paint()
        button('收起', close)
        button('取消下载', async (event) => {
          cancelled = true
          event.currentTarget.disabled = true
          await native.cancelDownload({ versionCode }).catch(() => {})
        })
      }
    }
    async function install() {
      if (installing || task !== job) return
      installing = true
      state.message = '请在系统窗口允许安装并确认更新。'
      render()
      try {
        await native.install()
        state.message = '已打开系统安装程序。请确认安装，完成后重新打开 MoneyLog。'
      } catch (error) {
        if (error.code === 'EXPIRED') {
          failure = error
          task = null
        }
        state.message = error.message || '未能打开安装程序，请重试。'
      } finally {
        installing = false
        render()
      }
    }
    const job = {
      origin,
      get ready() { return state.phase === 'ready' && !installing },
      reopen() {
        if (!view.panel.open) view = updateDialog()
        render()
      },
    }
    task = job
    render()
    const timer = setInterval(paint, 1000)
    async function transfer() {
      let listener
      try {
        listener = await native.addListener('downloadProgress', (event) => {
          if (task !== job || event.versionCode !== versionCode || event.total !== size ||
              event.received < state.received || event.received > size || state.phase === 'ready') return
          Object.assign(state, { phase: event.phase, received: event.received, changed: Date.now() })
          paint()
        })
        if (!cancelled) await native.download({ origin, versionCode, sha256, size })
      } catch (error) {
        failure = error
      } finally {
        clearInterval(timer)
        listener?.remove().catch(() => {})
      }
      if (cancelled || failure?.code === 'CANCELLED') {
        task = null
        view.close()
        return
      }
      if (failure) {
        task = null
        if (view.panel.open) render()
        else notice(failure.message || '下载失败，请重新检查更新。')
        return
      }
      state.phase = 'ready'
      if (!view.panel.open) notice('安装包已就绪，可在「关于 MoneyLog」继续安装。')
      else if (document.hidden) render()
      else await install()
    }
    void transfer()
  }
  async function check(origin, manual) {
    let storage
    try { storage = window.localStorage } catch {}
    const policy = updatePolicy(origin, storage, new Date().toDateString())
    if (!origin || (!manual && (!policy.due || checking || document.hidden))) return
    if (document.querySelector('.apk-update[open]')) return
    if (task?.ready && task.origin !== origin) task = null
    if (task) {
      if (manual && task.origin === origin) task.reopen()
      else if (manual) notice('另一台服务器的更新尚未结束。')
      return
    }
    let dialog
    if (manual) {
      dialog = updateDialog()
      dialog.show('检查更新', '', '正在获取版本信息…')
      dialog.button('取消', dialog.close)
    }
    checking = true
    try {
      const [info, release] = await Promise.all([currentInfo(), latestBuild(origin)])
      if (manual && !dialog.panel.open) return
      const current = '当前版本 ' + info.version
      if (!policy.offer(release.versionCode, Number(info.build), manual)) {
        if (!release.preparing) policy.checked()
        if (manual) {
          if (release.preparing) dialog.show('新版准备中', current, '服务器正在获取安装包，请稍后再检查。')
          else dialog.show('已是最新版本', current, '暂无可用的新版。')
          dialog.button('知道了', dialog.close)
        }
        return
      }
      if (!manual) {
        // Keep background checks from interrupting forms or other dialogs.
        if (task || document.hidden || document.querySelector('dialog[open], #layer > *, .au-page, .offline-view, input:focus')) return
        dialog = updateDialog()
      }
      policy.checked()
      const { show, button, close } = dialog
      const { size, versionCode } = release
      const title = '新版本 ' + release.version
      show(title, current, release.notes.trim() || '可更新至新版 MoneyLog。')
      button('立即更新 · ' + (size / 1048576).toFixed(1) + ' MB', () => start(origin, release, current, dialog))
      button('稍后提醒', close)
      button('跳过此版本', () => {
        policy.skip(versionCode)
        close()
      })
    } catch (error) {
      if (!dialog?.panel.open) return
      dialog.show('无法检查更新', '', error.message || '请检查网络及服务器，稍后重试。')
      dialog.button('重试', () => {
        dialog.close()
        void check(origin, true)
      })
      dialog.button('取消', dialog.close)
    } finally {
      checking = false
    }
  }
  window.moneylogCheckUpdates = (origin) => check(origin, true)
  window.moneylogAutoUpdate = (origin) => check(origin, false)
}
