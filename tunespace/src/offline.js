// Offline support: a copy of your library on this phone, and changes made offline that wait to be sent.

const LIBRARY_KEY = 'tunespace_library'  // { songs, favs, recent, playlists, at }
const OUTBOX_KEY = 'tunespace_outbox'    // [{ method, path, body }] in the order they were made
const LISTS_KEY = 'tunespace_downloaded_lists' // ['playlist:3', 'favourites']: kept downloaded and up to date

// ---------- the library copy ----------
export const saveLibrary = (lib) => {
  try { localStorage.setItem(LIBRARY_KEY, JSON.stringify({ ...lib, at: Date.now() })) } catch {}
}
export const loadLibrary = () => {
  try { return JSON.parse(localStorage.getItem(LIBRARY_KEY)) } catch { return null }
}
export const hasLibrary = () => { const l = loadLibrary(); return !!l?.songs?.length }

// ---------- changes waiting for the internet ----------
const readOutbox = () => { try { return JSON.parse(localStorage.getItem(OUTBOX_KEY)) || [] } catch { return [] } }
const writeOutbox = (items) => { try { localStorage.setItem(OUTBOX_KEY, JSON.stringify(items)) } catch {} }
export const outboxSize = () => readOutbox().length
export const queueChange = (method, path, body) => writeOutbox([...readOutbox(), { method, path, body }])

export const isOfflineError = (e) => e?.message === 'server not reachable'

// Sends the waiting changes in order. Stops at the first connection problem (they stay for next time);
// a change the server refuses (for example a song deleted meanwhile) is dropped. Returns how many were sent.
let flushing = null // the sending in progress, so two calls never send the same change twice
export function sendWaiting(api) {
  if (flushing) return flushing
  const run = async () => {
    let sent = 0
    for (;;) {
      const [next, ...rest] = readOutbox()
      if (!next) break
      try {
        const call = { PUT: api.put, POST: api.post, DELETE: api.del, PUTJSON: api.putJson }[next.method]
        await (next.method === 'PUTJSON' ? call(next.path, next.body) : call(next.path))
        sent += 1
      } catch (e) {
        if (isOfflineError(e) || e?.message === 'please log in again') break // try again later
      }
      writeOutbox(rest)
    }
    return sent
  }
  flushing = run().finally(() => { flushing = null })
  return flushing
}

// ---------- lists you chose to keep downloaded ----------
export const downloadedLists = () => { try { return JSON.parse(localStorage.getItem(LISTS_KEY)) || [] } catch { return [] } }
export const setListDownloaded = (key, on) => {
  const now = new Set(downloadedLists())
  on ? now.add(key) : now.delete(key)
  try { localStorage.setItem(LISTS_KEY, JSON.stringify([...now])) } catch {}
}
