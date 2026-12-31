// Keep the native shell and both demo modes independent of browser storage.
let pwaPrompt,
  pwaInstalled = false
function pwaInstallButton() {
  if (
    !onlineMode ||
    isMobile ||
    !globalThis.navigator ||
    pwaInstalled ||
    navigator.standalone ||
    globalThis.matchMedia?.('(display-mode: standalone)').matches
  )
    return ''
  return '<button class="pwa-install" type="button">' + icon('export', 17) + '添加到主屏幕</button>'
}

function pwaShowSteps() {
  const dialog = document.createElement('dialog')
  dialog.className = 'pwa-steps'
  dialog.setAttribute('aria-labelledby', 'pwa-title')
  dialog.innerHTML = `
    <div class="flex"><img src="/pwa/icon-180.png" alt="" width="38" height="38">
      <h2 id="pwa-title">把 MoneyLog 添加到主屏幕</h2></div>
    <h3>iPhone 或 iPad</h3>
    <p>用 Safari 打开账本，点「分享」→「添加到主屏幕」。如有「作为网页 App 打开」，请开启后点「添加」。</p>
    <h3>安卓手机</h3>
    <p>用 Chrome 打开账本，点右上角 ⋮，选择「添加到主屏幕」或「安装应用」，按提示确认。</p>
    <p class="pwa-note">首次请联网从桌面图标打开并登录。请只在自己的设备上保存账本。</p>
    <button class="act wide" type="button">知道了</button>`
  dialog.querySelector('button').onclick = () => dialog.close()
  dialog.onclose = () => dialog.remove()
  document.body.append(dialog)
  dialog.showModal()
}

if (onlineMode && !isMobile && globalThis.navigator) {
  if (navigator.serviceWorker) {
    navigator.serviceWorker.register('/sw.js', { updateViaCache: 'none' }).catch(() => {
      console.warn('暂时无法缓存离线界面，联网后请重新打开账本。')
    })
  }
  addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault()
    pwaPrompt = event
  })
  addEventListener('appinstalled', () => {
    pwaInstalled = true
    pwaPrompt = null
    document.querySelectorAll('.pwa-install').forEach((button) => button.remove())
  })
  document.addEventListener('click', async (event) => {
    if (!event.target.closest('.pwa-install')) return
    if (pwaPrompt) {
      const request = pwaPrompt
      pwaPrompt = null
      try {
        await request.prompt()
        return
      } catch {}
    }
    pwaShowSteps()
  })
}
