// Songs kept on this phone, in the app's private storage.
//  - "Kept" songs: saved automatically once you have listened for 30 seconds. The space is limited (you choose how
//    much): when it is full, the song not played for the longest time makes room; songs not played for the chosen
//    number of days are removed too.
//  - "Downloaded" songs: saved because you tapped Download. They are never removed automatically.
// Playing a song from here needs no download: no mobile data and none of your daily Backblaze allowance,
// and it works without internet. Cover pictures of these songs are kept too.

const CACHE = 'tunespace-songs-v1' // the service worker leaves this alone (it only cleans up its own app files)
const INDEX_KEY = 'tunespace_songcache' // { [songId]: { size, last, title, pinned } } — last = when last played
const SETTINGS_KEY = 'tunespace_songcache_settings'
const DAY = 24 * 60 * 60 * 1000

export const SIZE_CHOICES = [250, 500, 1000, 2000] // MB
export const DAY_CHOICES = [7, 30, 90]
const DEFAULTS = { on: true, mb: 500, days: 30 }

export const supported = () => typeof caches !== 'undefined' && typeof Response !== 'undefined'

export const cacheSettings = () => {
  try { return { ...DEFAULTS, ...JSON.parse(localStorage.getItem(SETTINGS_KEY) || '{}') } } catch { return { ...DEFAULTS } }
}
export const saveCacheSettings = (s) => { try { localStorage.setItem(SETTINGS_KEY, JSON.stringify({ ...cacheSettings(), ...s })) } catch {} }

// The list of saved songs, read once and kept in memory (written back on every change).
let index = null
const readIndex = () => { if (!index) { try { index = JSON.parse(localStorage.getItem(INDEX_KEY) || '{}') } catch { index = {} } } return index }
const listeners = new Set()
export const onCacheChange = (fn) => { listeners.add(fn); return () => listeners.delete(fn) }
const writeIndex = (idx) => {
  index = idx
  try { localStorage.setItem(INDEX_KEY, JSON.stringify(idx)) } catch {}
  listeners.forEach((fn) => { try { fn() } catch {} })
}
export const resetMemory = () => { index = null } // (for tests)

const keyOf = (id) => `${location.origin}/__tunespace_song__/${id}` // a private name, never a real web address
const coverKey = (url) => `${location.origin}/__tunespace_cover__/${encodeURIComponent(url.split('?')[0])}`
const open = () => caches.open(CACHE)

const autoOn = () => cacheSettings().on
// On the phone and playable: downloaded songs always; kept songs while keeping is switched on.
export const isCached = (id) => { if (!supported() || id == null) return false; const x = readIndex()[id]; return !!x && (x.pinned || autoOn()) }
export const isPinned = (id) => !!readIndex()[id]?.pinned
export const cachedIds = () => Object.keys(readIndex()).filter((id) => isCached(id)).map(Number)
export const pinnedIds = () => Object.entries(readIndex()).filter(([, x]) => x.pinned).map(([id]) => Number(id))

export const cacheUsage = () => {
  const all = Object.values(readIndex())
  const sum = (l) => l.reduce((n, x) => n + (x.size || 0), 0)
  const pinned = all.filter((x) => x.pinned)
  const auto = all.filter((x) => !x.pinned)
  return { count: auto.length, bytes: sum(auto), pinnedCount: pinned.length, pinnedBytes: sum(pinned) }
}

// The saved song as a Blob (and marks it as just played), or null.
export async function getCached(id) {
  if (!isCached(id)) return null
  try {
    const res = await (await open()).match(keyOf(id))
    if (!res) { forget(id); return null } // the phone cleared it: just download it again
    const blob = await res.blob()
    touchCached(id)
    return blob
  } catch { return null }
}

// Marks a saved song as just played (kept songs then stay longer).
export const touchCached = (id) => {
  const idx = readIndex()
  if (idx[id]) writeIndex({ ...idx, [id]: { ...idx[id], last: Date.now() } })
}

let persistAsked = false
// Saves a song. { pin: true } = a download you asked for (never removed automatically). Returns true when saved.
export async function putCached(song, blob, { pin = false } = {}) {
  const set = cacheSettings()
  if (!supported() || !blob?.size) return false
  if (!pin && (!set.on || blob.size > set.mb * 1048576)) return false
  if (!persistAsked) { persistAsked = true; navigator.storage?.persist?.().catch(() => {}) } // ask Android to keep it
  if (!pin) await removeOld(blob.size) // make room first
  try {
    await (await open()).put(keyOf(song.id), new Response(blob, { headers: { 'Content-Type': blob.type || 'audio/mpeg' } }))
  } catch {
    return false // the phone is out of space; the song simply streams as before
  }
  const idx = readIndex()
  writeIndex({ ...idx, [song.id]: { size: blob.size, last: Date.now(), title: song.title, pinned: pin || !!idx[song.id]?.pinned, cover: song.cover || null } })
  return true
}

// Turns a song that is already saved into a download (or back into a normal kept song).
export const setPinned = (id, pin) => {
  const idx = readIndex()
  if (!idx[id]) return false
  writeIndex({ ...idx, [id]: { ...idx[id], pinned: pin, last: Date.now() } })
  return true
}

const forget = (id) => { const idx = { ...readIndex() }; delete idx[id]; writeIndex(idx) }

export async function removeCached(id) {
  forget(id)
  try { await (await open()).delete(keyOf(id)) } catch {}
}

// Removes kept songs not played for the chosen days, then the least recently played until `room` more bytes fit.
// Downloaded songs are never touched here.
export async function removeOld(room = 0) {
  const { mb, days } = cacheSettings()
  const idx = { ...readIndex() }
  const now = Date.now()
  const gone = []
  for (const [id, x] of Object.entries(idx)) if (!x.pinned && now - (x.last || 0) > days * DAY) gone.push(id)
  gone.forEach((id) => delete idx[id])
  const auto = Object.entries(idx).filter(([, x]) => !x.pinned)
  let total = auto.reduce((n, [, x]) => n + (x.size || 0), 0)
  for (const [id, x] of auto.sort((a, b) => (a[1].last || 0) - (b[1].last || 0))) {
    if (total + room <= mb * 1048576) break
    total -= x.size || 0
    delete idx[id]
    gone.push(id)
  }
  if (!gone.length) return 0
  writeIndex(idx)
  try { const c = await open(); await Promise.all(gone.map((id) => c.delete(keyOf(id)))) } catch {}
  return gone.length
}

// ---------- cover pictures of saved songs ----------
const coverUrls = new Map() // picture address -> address of the copy on the phone
export async function putCover(url, blob) {
  if (!supported() || !url || !blob?.size) return
  try { await (await open()).put(coverKey(url), new Response(blob, { headers: { 'Content-Type': blob.type || 'image/jpeg' } })) } catch {}
}
export const hasCover = async (url) => { try { return !!(await (await open()).match(coverKey(url))) } catch { return false } }
// The phone's copy of a cover picture, or null.
export async function coverFromPhone(url) {
  if (!supported() || !url) return null
  const k = url.split('?')[0]
  if (coverUrls.has(k)) return coverUrls.get(k)
  try {
    const res = await (await open()).match(coverKey(url))
    if (!res) return null
    const u = URL.createObjectURL(await res.blob())
    coverUrls.set(k, u)
    return u
  } catch { return null }
}

// Keeps the list and the stored files in step: removes songs deleted from the library, entries whose file the
// phone lost, stray files, and pictures no saved song uses. `library` = [{ id, cover }].
export async function tidyCache(library) {
  if (!supported()) return
  const idx = { ...readIndex() }
  const byId = new Map(library.map((s) => [String(s.id), s]))
  let c
  try { c = await open() } catch { return }
  const stored = new Set((await c.keys()).map((r) => r.url))
  for (const id of Object.keys(idx)) {
    if (!byId.has(String(id)) || !stored.has(keyOf(id))) delete idx[id]
    else idx[id] = { ...idx[id], cover: byId.get(String(id)).cover || null } // the picture may have changed
  }
  writeIndex(idx)
  const wanted = new Set([...Object.keys(idx).map(keyOf), ...Object.values(idx).filter((x) => x.cover).map((x) => coverKey(x.cover))])
  await Promise.all([...stored].filter((u) => !wanted.has(u)).map((u) => c.delete(u)))
  await removeOld()
}

export async function clearCache({ downloads = true } = {}) {
  if (downloads) {
    writeIndex({})
    try { await caches.delete(CACHE) } catch {}
    coverUrls.clear()
    return
  }
  const idx = readIndex()
  const auto = Object.keys(idx).filter((id) => !idx[id].pinned)
  writeIndex(Object.fromEntries(Object.entries(idx).filter(([, x]) => x.pinned)))
  try { const c = await open(); await Promise.all(auto.map((id) => c.delete(keyOf(id)))) } catch {}
}
