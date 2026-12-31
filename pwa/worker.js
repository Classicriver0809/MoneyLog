// The server prepends cacheName and integrity for the current app shell.
// addAll is atomic. A partial release or a proxy's login page cannot replace
// the previous shell. Let existing windows keep their version until closed.
self.addEventListener('install', (event) => {
  const files = Object.entries(integrity).map(
    ([path, hash]) => new Request(path, { cache: 'no-store', redirect: 'error', integrity: hash }),
  )
  event.waitUntil(caches.open(cacheName).then((cache) => cache.addAll(files)))
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const names = await caches.keys()
      await Promise.all(
        names.filter((n) => n.startsWith('moneylog-shell-') && n !== cacheName).map((n) => caches.delete(n)),
      )
      await self.clients.claim()
    })(),
  )
})

self.addEventListener('fetch', (event) => {
  const { request } = event
  const { origin, pathname, search } = new URL(request.url)
  if (request.method !== 'GET' || origin !== self.location.origin || search) return
  const path = pathname === '/index.html' ? '/' : pathname
  // Never intercept API requests, private data, downloads, or the demo page.
  if (!Object.hasOwn(integrity, path)) return
  event.respondWith(caches.match(path, { cacheName }).then((hit) => hit || fetch(request)))
})
