// Songs kept on this phone.
// A song you listen to (30 seconds or more) is saved in the app's private storage on the phone, so playing it
// again needs no download: no mobile data and none of your daily Backblaze download allowance.
// The space is limited (you choose how much): when it is full, the song not played for the longest time makes room.
// Songs not played for the chosen number of days are removed too.

const CACHE = 'tunespace-songs-v1' // the service worker leaves this alone (it only cleans up its own app files)
const INDEX_KEY = 'tunespace_songcache' // { [songId]: { size, last, title } } — last = when it was last played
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

const readIndex = () => { try { return JSON.parse(localStorage.getItem(INDEX_KEY) || '{}') } catch { return {} } }
const writeIndex = (idx) => { try { localStorage.setItem(INDEX_KEY, JSON.stringify(idx)) } catch {} }
const keyOf = (id) => `${location.origin}/__tunespace_song__/${id}` // a private name, never a real web address
const open = () => caches.open(CACHE)

export const isCached = (id) => supported() && cacheSettings().on && !!readIndex()[id]

export const cacheUsage = () => {
  const items = Object.values(readIndex())
  return { count: items.length, bytes: items.reduce((n, x) => n + (x.size || 0), 0) }
}

// The saved song as a Blob (and marks it as just played), or null.
export async function getCached(id) {
  if (!isCached(id)) return null
  try {
    const res = await (await open()).match(keyOf(id))
    if (!res) { forget(id); return null } // the phone cleared it: just download it again
    const blob = await res.blob()
    const idx = readIndex()
    if (idx[id]) { idx[id].last = Date.now(); writeIndex(idx) }
    return blob
  } catch { return null }
}

// Marks a saved song as just played (keeps it longer).
export const touchCached = (id) => {
  const idx = readIndex()
  if (idx[id]) { idx[id].last = Date.now(); writeIndex(idx) }
}

let persistAsked = false
// Saves a song. Returns true when it was kept.
export async function putCached(song, blob) {
  const set = cacheSettings()
  if (!supported() || !set.on || !blob?.size || blob.size > set.mb * 1048576) return false
  if (!persistAsked) { persistAsked = true; navigator.storage?.persist?.().catch(() => {}) } // ask Android to keep it
  await removeOld(blob.size) // make room first
  try {
    await (await open()).put(keyOf(song.id), new Response(blob, { headers: { 'Content-Type': blob.type || 'audio/mpeg' } }))
  } catch {
    return false // the phone is out of space; the song simply streams as before
  }
  const idx = readIndex()
  idx[song.id] = { size: blob.size, last: Date.now(), title: song.title }
  writeIndex(idx)
  return true
}

const forget = (id) => { const idx = readIndex(); delete idx[id]; writeIndex(idx) }

export async function removeCached(id) {
  forget(id)
  try { await (await open()).delete(keyOf(id)) } catch {}
}

// Removes songs not played for the chosen days, then the least recently played until `room` more bytes fit.
export async function removeOld(room = 0) {
  const { mb, days } = cacheSettings()
  const idx = readIndex()
  const now = Date.now()
  const gone = []
  for (const [id, x] of Object.entries(idx)) if (now - (x.last || 0) > days * DAY) gone.push(id)
  gone.forEach((id) => delete idx[id])
  let total = Object.values(idx).reduce((n, x) => n + (x.size || 0), 0)
  const oldestFirst = Object.entries(idx).sort((a, b) => (a[1].last || 0) - (b[1].last || 0))
  for (const [id, x] of oldestFirst) {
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

// Keeps the list and the stored files in step; removes songs that were deleted from the library.
export async function tidyCache(libraryIds) {
  if (!supported()) return
  const idx = readIndex()
  const keep = new Set(libraryIds.map(String))
  let c
  try { c = await open() } catch { return }
  const stored = new Set((await c.keys()).map((r) => r.url))
  for (const id of Object.keys(idx)) {
    if (!keep.has(String(id)) || !stored.has(keyOf(id))) delete idx[id]
  }
  writeIndex(idx)
  const listed = new Set(Object.keys(idx).map(keyOf))
  await Promise.all([...stored].filter((u) => !listed.has(u)).map((u) => c.delete(u))) // files no longer listed
  await removeOld()
}

export async function clearCache() {
  writeIndex({})
  try { await caches.delete(CACHE) } catch {}
}
