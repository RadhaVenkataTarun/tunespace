// TuneSpace service worker: keeps the app itself (its page, design and program files) on the device, so the app
// opens without internet, and makes it installable.
// It never touches the API, songs or pictures. Songs you listened to or downloaded are kept separately by the app,
// in 'tunespace-songs-*'; this file never deletes them.
const CACHE = 'tunespace-shell-v3' // change the number to force everyone to refresh the cached app files
const FIXED = ['/manifest.webmanifest', '/favicon.svg', '/icons/icon-192.png', '/icons/icon-512.png', '/icons/maskable-512.png']

// The design and program files a page needs (their names change with every new version of the app).
const filesOf = (html) => [...new Set([...html.matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g)].map((m) => m[1]))]

// Stores the newest page together with everything it needs. Only when all of it arrived is the page replaced,
// so the stored page never points at files that are not stored.
async function storeApp(pageResponse) {
  const html = await pageResponse.clone().text()
  const c = await caches.open(CACHE)
  const missing = []
  for (const url of filesOf(html)) if (!(await c.match(url))) missing.push(url)
  await c.addAll(missing)
  await c.put('/', pageResponse)
}

self.addEventListener('install', (e) => {
  e.waitUntil((async () => {
    const page = await fetch('/', { cache: 'reload' })
    if (!page.ok) throw new Error('could not fetch the app page')
    await storeApp(page)
    const c = await caches.open(CACHE)
    await Promise.all(FIXED.map((u) => c.add(new Request(u, { cache: 'reload' })).catch(() => {}))) // optional extras
    await self.skipWaiting()
  })())
})

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('tunespace-shell-') && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  )
})

self.addEventListener('fetch', (e) => {
  const req = e.request
  const url = new URL(req.url)
  if (req.method !== 'GET' || url.origin !== self.location.origin || url.pathname.startsWith('/api/')) return

  // Opening the app: the newest version when online (stored with its files for next time), the stored copy offline.
  if (req.mode === 'navigate') {
    e.respondWith(
      fetch(req)
        .then((res) => {
          if (res.ok) e.waitUntil(storeApp(res.clone()).catch(() => {}))
          return res
        })
        .catch(async () => (await caches.match('/')) || Response.error())
    )
    return
  }

  // App files have unique names, so a stored copy is always correct.
  if (url.pathname.startsWith('/assets/') || url.pathname.startsWith('/icons/') || FIXED.includes(url.pathname)) {
    e.respondWith(
      caches.match(req).then((hit) =>
        hit || fetch(req).then((res) => {
          if (res.ok) { const copy = res.clone(); e.waitUntil(caches.open(CACHE).then((c) => c.put(req, copy))) }
          return res
        })
      )
    )
  }
})
