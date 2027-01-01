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
    if (!response.ok) throw Error('无法检查更新')
    const { versionCode, version, size, sha256, notes } = await response.json()
    if (
      !Number.isInteger(versionCode) || versionCode <= 0 || versionCode > 2100000000 ||
      !Number.isInteger(size) || size <= 0 || size > 64 * 1024 * 1024 ||
      typeof sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(sha256) ||
      typeof version !== 'string' || !/^\d+\.\d+\.\d+-build\.\d+$/.test(version) ||
      typeof notes !== 'string'
    ) throw Error('更新信息不完整')
    return { versionCode, version, size, sha256, notes: notes.slice(0, 2000) }
  } finally {
    clearTimeout(timer)
  }
}

function updateDialog() {
  const panel = document.createElement('dialog')
  panel.className = 'pwa-steps apk-update'
  panel.setAttribute('aria-labelledby', 'apk-title')
  panel.innerHTML = `<h2 id="apk-title"></h2><p class="apk-version"></p>
    <p class="pwa-note" role="status"></p><div class="apk-actions"></div>`
  const actions = panel.querySelector('.apk-actions')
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
    panel.querySelector('.pwa-note').textContent = content
    actions.replaceChildren()
  }
  panel.onclose = () => panel.remove()
  document.body.append(panel)
  panel.showModal()
  return { panel, show, button, close: () => panel.close() }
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

export function enableUpdates() {
  let checking = false
  async function currentInfo() {
    const info = await App.getInfo()
    if (!/^[0-9]+$/.test(info.build)) throw Error('无法读取当前版本')
    window.moneylogVersion = info.version
    return info
  }
  currentInfo().catch(() => {})
  async function check(origin, manual) {
    let storage
    try { storage = window.localStorage } catch {}
    const policy = updatePolicy(origin, storage, new Date().toDateString())
    if (!origin || (!manual && (!policy.due || checking || document.hidden))) return
    if (document.querySelector('.apk-update[open]')) return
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
        policy.checked()
        if (manual) {
          dialog.show('已是最新版本', current, '暂无可用的新版。')
          dialog.button('知道了', dialog.close)
        }
        return
      }
      if (!manual) {
        // Keep background checks from interrupting forms or other dialogs.
        if (document.hidden || document.querySelector('dialog[open], #layer > *, .au-page, .offline-view, input:focus')) return
        dialog = updateDialog()
      }
      policy.checked()
      const { show, button, close, panel } = dialog
      const { size, sha256, versionCode } = release
      const title = '新版本 ' + release.version
      show(title, current, release.notes.trim() || '可更新至新版 MoneyLog。')
      button('立即更新 · ' + (size / 1048576).toFixed(1) + ' MB', download)
      button('稍后提醒', close)
      button('跳过此版本', () => {
        policy.skip(versionCode)
        close()
      })
      async function download() {
        show(title, current, '正在下载并校验安装包…')
        button('关闭', close)
        try {
          await updater.download({ origin, versionCode, sha256, size })
          if (!panel.open) return
          if (document.hidden) {
            show(title, current, '安装包校验已通过。')
            button('继续安装', install)
            button('取消', close)
          } else await install()
        } catch (e) {
          if (!panel.open) return
          show('下载失败', current, e.message || '请检查网络后重试。')
          button('重试', download)
          button('取消', close)
        }
      }
      async function install() {
        show(title, current, '请在系统窗口确认安装。')
        try {
          await updater.install()
          close()
        } catch (e) {
          if (!panel.open) return
          show('安装未完成', current, e.message || '请重试。')
          button('重试', download)
          button('取消', close)
        }
      }
    } catch {
      if (!dialog?.panel.open) return
      dialog.show('无法检查更新', '', '请检查网络及服务器，稍后重试。')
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
