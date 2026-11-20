// TuneSpace service worker: keeps the app itself (its page, design and program files) on the device, so the app
// opens without internet, and makes it installable.
// It never touches the API, songs or pictures. Songs you listened to or downloaded are kept separately by the app,
// in 'tunespace-songs-*'; this file never deletes them.
const CACHE = 'tunespace-shell-v3' // (v3 kept on purpose: the stored files stay valid) // change the number to force everyone to refresh the cached app files
const FIXED = ['/manifest.webmanifest', '/favicon.svg', '/icons/icon-192.png', '/icons/icon-512.png', '/icons/maskable-512.png']

// The design and program files a page needs (their names change with every new version of the app).
const filesOf = (html) => [...new Set([...html.matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g)].map((m) => m[1]))]

// Stores the newest page together with everything it needs. Only when all of it arrived is the page replaced,
// so the stored page never points at files that are not stored.
async function storeApp(pageResponse) {
  const html = await pageResponse.clone().text()
  const c = await caches.open(CACHE)
  const before = await c.match('/').then((r) => (r ? r.text() : null))
  const missing = []
  for (const url of filesOf(html)) if (!(await c.match(url))) missing.push(url)
  await c.addAll(missing)
  await c.put('/', pageResponse)
  return before !== null && before !== html // a newer version was stored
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

  // Opening the app: the stored copy straight away (no waiting for the internet, so the phone's launch screen
  // disappears sooner), while the newest version is fetched in the background and stored for the next opening.
  if (req.mode === 'navigate') {
    const update = fetch(req).then(async (res) => {
      if (res.ok && await storeApp(res.clone())) { // tell the open app: "a new version is ready"
        for (const client of await self.clients.matchAll({ type: 'window' })) client.postMessage({ type: 'tunespace-update' })
      }
      return res
    })
    e.waitUntil(update.catch(() => {}))
    e.respondWith(caches.match('/').then((stored) => stored || update).catch(() => Response.error()))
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
