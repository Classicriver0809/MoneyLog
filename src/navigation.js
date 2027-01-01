// The browser only receives depth markers. Ledger data stays in the app.
let authPage = ''
const authParents = []
function rememberAuthPage(mode) {
  if (mode === 'join' || (mode === 'server' && apiBase)) {
    if (authPage && authPage !== mode) authParents.push(authPage)
  } else authParents.length = 0
  authPage = mode
}
function backDepth() {
  if (onlineMode && !signedIn) return authParents.length
  return (
    historyStack.length +
    Number(view === '流水' && !!filter.search) +
    Number(!!layer.firstElementChild) +
    parentSheets.length +
    Number(!!layer.querySelector('.trsubpanel'))
  )
}
function navigateBack() {
  const dialog = document.querySelector('dialog[open]')
  if (dialog) dialog.close()
  else if (onlineMode && (writing || main.querySelector('.au-submit:disabled'))) return true
  else if (onlineMode && !signedIn) {
    if (!authParents.length) return false
    authPage = authParents.pop()
    renderAuth(authPage)
  } else if (layer.querySelector('.trsubpanel')) layer.querySelector('.trsubpanel').remove()
  else if (parentSheets.length) {
    form = null
    layer.replaceChildren(parentSheets.pop())
  } else if (layer.firstElementChild) closeSheet()
  else if (view === '流水' && filter.search) action('trSearchOff')
  else if (historyStack.length || view !== '首页') action('back')
  else if (isMobile && !onlineMode) location.replace('?')
  else return false
  return true
}

if (typeof window !== 'undefined' && typeof MutationObserver !== 'undefined') {
  window.moneylogBack = navigateBack
  // Android sends system back directly via Capacitor. Browser/PWA back
  // navigates same-document entries, including sheets opened over a page.
  if (!isMobile && location.protocol !== 'file:') {
    let moving = false
    history.replaceState({ moneylogDepth: 0 }, '')
    function alignHistory() {
      if (moving) return
      const target = backDepth()
      let depth = history.state?.moneylogDepth ?? 0
      if (depth > target) {
        moving = true
        history.go(target - depth)
      } else {
        while (depth < target) history.pushState({ moneylogDepth: ++depth }, '')
      }
    }
    window.addEventListener('popstate', (event) => {
      if (!moving && event.state?.moneylogDepth < backDepth()) navigateBack()
      moving = false
      alignHistory()
    })
    const changes = new MutationObserver(alignHistory)
    changes.observe(main, { childList: true })
    changes.observe(layer, { childList: true })
  }

  // Fallback for web views where the OS does not consume edge swipes.
  // Only claim a single inward swipe, leaving row tools and scrolling alone.
  let edge
  document.addEventListener('touchstart', (event) => {
    edge = null
    if (event.touches.length !== 1 || event.target.closest('input,textarea,select')) return
    const { clientX: x, clientY: y } = event.touches[0]
    const dir = x <= 22 ? 1 : x >= innerWidth - 22 ? -1 : 0
    if (dir && backDepth()) edge = { x, y, dir, depth: backDepth() }
  }, { passive: true })
  document.addEventListener('touchcancel', () => { edge = null })
  document.addEventListener('touchend', (event) => {
    const start = edge
    edge = null
    if (!start || start.depth !== backDepth() || event.touches.length) return
    const { clientX: x, clientY: y } = event.changedTouches[0]
    const distance = (x - start.x) * start.dir
    if (distance < 60 || distance < 2 * Math.abs(y - start.y)) return
    if (event.cancelable) event.preventDefault()
    navigateBack()
  }, { passive: false })
}
