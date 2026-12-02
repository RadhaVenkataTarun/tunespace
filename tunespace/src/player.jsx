import { createContext, useContext, useEffect, useRef, useState } from 'react'
import { api, API_ORIGIN, mediaUrl, getAuth, saveAuth } from './api'
import { resize } from './components/EditSong'
import { BUILD_TIME } from './version'
import { isCached, getCached, putCached, touchCached, removeCached, tidyCache, cacheSettings, onCacheChange, cachedIds, pinnedIds, setPinned, isPinned, putCover, hasCover } from './songCache'
import { saveLibrary, loadLibrary, queueChange, sendWaiting, isOfflineError, downloadedLists, setListDownloaded } from './offline'

const PlayerCtx = createContext(null)
export const usePlayer = () => useContext(PlayerCtx)

const MAX_MB = 100
const shuffled = (a) => {
  const r = [...a]
  for (let i = r.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [r[i], r[j]] = [r[j], r[i]] }
  return r
}
const hueOf = (t) => [...t].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 360, 7)
const readDuration = (url) =>
  new Promise((res) => {
    const a = new Audio()
    a.preload = 'metadata'
    const t = setTimeout(() => res(0), 8000) // never wait forever: the server reads the length from the file anyway
    a.onloadedmetadata = () => { clearTimeout(t); res(Math.round(a.duration) || 0) }
    a.onerror = () => { clearTimeout(t); res(0) }
    a.src = url
  })

// How songs play: 'memory' = downloaded ahead and played from memory (instant start),
// 'stream' = every song streams from the internet (some phones only keep the lock-screen player this way).
export const PLAYMODE_KEY = 'tunespace_playmode'
const streamOnly = () => { try { return localStorage.getItem(PLAYMODE_KEY) === 'stream' } catch { return false } }

// Android: Chrome gives up the right to play sound ("audio focus") the moment a song ends and no other player is
// running, and must ask Android again for the next song; with the screen off Android may refuse, and Chrome then
// pauses the new song at once. A silent looping player that runs alongside the music keeps the session alive
// between songs. On by default on Android, can be turned off in Settings. (iPhones only allow one player.)
export const KEEPALIVE_KEY = 'tunespace_keepalive'
export const isAndroid = () => /Android/i.test(navigator.userAgent)
const keepAliveOn = () => { if (!isAndroid()) return false; try { return localStorage.getItem(KEEPALIVE_KEY) !== 'off' } catch { return true } }
const silentWav = (secs = 20, rate = 8000) => { // 20 s of digital silence (8-bit mono), made on the phone
  const b = new Uint8Array(44 + secs * rate)
  const v = new DataView(b.buffer)
  const text = (o, t) => [...t].forEach((c, k) => { b[o + k] = c.charCodeAt(0) })
  text(0, 'RIFF'); v.setUint32(4, 36 + secs * rate, true); text(8, 'WAVE'); text(12, 'fmt ')
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true); v.setUint32(24, rate, true)
  v.setUint32(28, rate, true); v.setUint16(32, 1, true); v.setUint16(34, 8, true); text(36, 'data'); v.setUint32(40, secs * rate, true)
  b.fill(128, 44) // 128 = silence for 8-bit sound
  return URL.createObjectURL(new Blob([b], { type: 'audio/wav' }))
}

// Equalizer (optional, off by default): bass / middle / treble in decibels. Switching it on or off takes effect
// when the app restarts, so with it off the normal playback path is untouched.
export const EQ_KEY = 'tunespace_eq'
export const eqSettings = () => { try { return { on: false, bass: 0, mid: 0, treble: 0, ...JSON.parse(localStorage.getItem(EQ_KEY) || '{}') } } catch { return { on: false, bass: 0, mid: 0, treble: 0 } } }
export const saveEq = (v) => { try { localStorage.setItem(EQ_KEY, JSON.stringify({ ...eqSettings(), ...v })) } catch {} window.dispatchEvent(new Event('tunespace-eq')) }
const eqAtStart = typeof window !== 'undefined' && eqSettings().on && !!(window.AudioContext || window.webkitAudioContext)
export const eqRunning = () => eqAtStart

// When the app goes to the background, loading ahead waits this long, so it does not compete with the app being opened.
export const AHEAD_DELAY_HIDDEN = 4000

// Crossfade length in seconds (0 = off), set in Settings.
export const CROSSFADE_KEY = 'tunespace_crossfade'
const fadeSecs = () => { try { const n = Number(localStorage.getItem(CROSSFADE_KEY)); return n > 0 && n <= 12 && !gapSecs() ? n : 0 } catch { return 0 } }
// A short silence between songs (0 = none), set in Settings → Between songs. A pause and a crossfade never both apply.
export const GAP_KEY = 'tunespace_gap'
const gapSecs = () => { try { const n = Number(localStorage.getItem(GAP_KEY)); return n > 0 && n <= 5 ? n : 0 } catch { return 0 } }
// iPhones and iPads ignore volume changes from web pages, so a crossfade cannot fade there.
let volumeOk = null
export const canFadeVolume = () => {
  if (volumeOk === null) { try { const a = document.createElement('audio'); a.volume = 0.5; volumeOk = Math.abs(a.volume - 0.5) < 0.01 } catch { volumeOk = false } }
  return volumeOk
}

// Fingerprint of a file, to ask the server "is this already in my library?" before uploading it.
const sha256Hex = async (file) => {
  try {
    if (!crypto?.subtle) return null
    const d = await crypto.subtle.digest('SHA-256', await file.arrayBuffer())
    return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('')
  } catch { return null }
}

const idle = { id: 0, title: 'Nothing playing', artist: 'Add songs to begin', album: '', genre: '', dur: 0, hue: 260 }
const fromApi = (s) => ({
  id: s.id, title: s.title, artist: s.artist, album: s.album, genre: s.genre, dur: s.duration,
  hue: hueOf(s.title + s.artist), src: s.audio_url ? API_ORIGIN + s.audio_url : null, remote: true, storage: s.storage,
  cover: s.cover_url ? API_ORIGIN + s.cover_url : null, plays: s.plays ?? 0,
})

const SAVE_KEY = 'tunespace_player'
const fmtTime = (t = 0) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`
const readSaved = () => { try { return JSON.parse(localStorage.getItem(SAVE_KEY)) } catch { return null } }

// Tells the phone's lock screen / notification how far into the song we are.
const syncPosition = (a) => {
  try {
    if (a.duration && isFinite(a.duration)) navigator.mediaSession?.setPositionState?.({ duration: a.duration, position: Math.min(a.currentTime, a.duration), playbackRate: a.playbackRate || 1 })
  } catch {}
}

// A small diary of what the player did (kept on this device only). Settings shows it, so a problem that only
// happens with the screen locked can be read afterwards.
const LOG_KEY = 'tunespace_playlog'
export const readLog = () => { try { return JSON.parse(localStorage.getItem(LOG_KEY)) || [] } catch { return [] } }
export const clearLog = () => { try { localStorage.removeItem(LOG_KEY) } catch {} }
const log = (event, detail = '') => {
  try {
    const t = new Date()
    const entry = `${t.toLocaleTimeString()} ${document.visibilityState === 'hidden' ? '[locked]' : '[screen on]'} ${event}${detail ? ` ${detail}` : ''}`
    localStorage.setItem(LOG_KEY, JSON.stringify([...readLog(), entry].slice(-150)))
  } catch {}
}

// Lock-screen / notification details. Set directly (not after a React render), because with the screen locked
// the phone only keeps the media notification while the details and the "playing" state stay continuous.
const setSessionInfo = (s) => {
  const ms = navigator.mediaSession
  if (!ms || !s || !window.MediaMetadata) return
  try {
    ms.metadata = new MediaMetadata({
      title: s.title, artist: s.artist, album: s.album || '',
      artwork: s.cover ? [{ src: mediaUrl(s.cover), sizes: '512x512' }] : [{ src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png' }],
    })
  } catch {}
}
const logDevice = () => {
  const installed = window.matchMedia?.('(display-mode: standalone)').matches ? 'installed app' : 'browser tab'
  const ua = navigator.userAgent.replace(/^Mozilla\/5\.0 /, '').slice(0, 160)
  log('device', `version ${BUILD_TIME || 'development'}; ${installed}; play mode: ${streamOnly() ? 'stream' : 'memory'}; crossfade: ${fadeSecs() || 'off'}; keep-alive: ${keepAliveOn() ? 'on' : 'off'}; ${ua}`)
}
// One line describing the player, for the log.
const playerState = (a) => {
  const src = a.getAttribute('src') || ''
  const kind = src.startsWith('blob:') ? 'memory' : src ? 'streaming' : 'none'
  const len = a.duration && isFinite(a.duration) ? fmtTime(a.duration) : String(a.duration)
  return `${kind}, length ${len}, ready ${a.readyState}, network ${a.networkState}${a.error ? `, error ${a.error.code}` : ''}`
}
const setSessionState = (state) => { try { if (navigator.mediaSession) navigator.mediaSession.playbackState = state } catch {} }

// After a call (or another app's sound) stopped the music, coming back to TuneSpace within this time carries on playing.
const RESUME_WITHIN = 30 * 60 * 1000

const appReadyAt =typeof performance !== 'undefined' ? performance.now() : 0 // when the app's program started

export function PlayerProvider({ children }) {
  // ONE audio player for the whole app. Phones keep the lock-screen controls and background playback alive best this way.
  const [audio] = useState(() => {
    const el = new Audio()
    if (eqAtStart) el.crossOrigin = 'anonymous' // the equalizer can only change sound it is allowed to read
    el.preload = 'auto'
    el.setAttribute('playsinline', '')
    el.style.display = 'none'
    document.body.appendChild(el)
    return el
  })
  // Crossfade helper: plays the last seconds of the OLD song while the main player already plays the new one.
  // The main player stays the only one the lock screen knows about.
  const [tail] = useState(() => {
    const el = new Audio()
    el.preload = 'auto'
    el.setAttribute('playsinline', '')
    el.style.display = 'none'
    document.body.appendChild(el)
    return el
  })
  const fade = useRef(null) // { id, D, starting, handoff, t0, timer, giveUp } while a crossfade runs
  // Silent keep-alive player (Android): plays while the music plays, including the moments between songs.
  const [keep] = useState(() => {
    const el = new Audio()
    el.loop = true
    el.preload = 'auto'
    el.setAttribute('playsinline', '')
    el.style.display = 'none'
    document.body.appendChild(el)
    return el
  })
  const keepAlive = (on) => {
    if (!on || !keepAliveOn()) { if (!keep.paused) keep.pause(); return }
    if (!keep.getAttribute('src')) keep.src = silentWav()
    keep.volume = 1 // must not be muted: Chrome pauses muted players in the background
    if (keep.paused) keep.play().then(() => log('keep-alive running')).catch((e) => log('keep-alive could not start', e?.name || 'error'))
  }
  // Sleep timer: { mode: 'time', until } or { mode: 'song' }. Only when you set it; cleared once it has stopped the music.
  const [sleep, setSleepState] = useState(null)
  const sleepRef = useRef(null)
  const [, setTick] = useState(0) // re-draws the sleep countdown
  const [songs, setSongs] = useState([])
  const [queue, setQueue] = useState([])
  const [index, setIndex] = useState(0)
  const [playing, setPlaying] = useState(false)
  const [shuffle, setShuffle] = useState(false)
  const [repeat, setRepeat] = useState('off') // off | all | one
  const [volume, setVolume] = useState(0.7)
  const [time, setTime] = useState(0)
  const [duration, setDuration] = useState(0)
  const [recent, setRecent] = useState([])
  const [favs, setFavs] = useState(new Set())
  const [notice, setNotice] = useState('')
  const [buffering, setBuffering] = useState(false)
  const [online, setOnline] = useState(false) // the server can be reached
  const onlineRef = useRef(false)
  const [connecting, setConnecting] = useState(false) // showing the saved library while the server wakes up
  const loaded = useRef(false) // the library is shown (from the server, or from the copy on this phone)
  const [kept, setKept] = useState(() => new Set(cachedIds()))       // songs that can play from this phone
  const [pinned, setPinnedSet] = useState(() => new Set(pinnedIds())) // songs you downloaded
  const [dl, setDl] = useState(null) // download progress: { done, total, failed }
  const [uploading, setUploading] = useState(null)
  const [playlists, setPlaylists] = useState([])
  const [editing, setEditing] = useState(null)
  const [nowOpen, setNowOpen] = useState(false)
  const [queueOpen, setQueueOpen] = useState(false)
  const base = useRef([]) // original (unshuffled) order of the active list
  const live = useRef({ queue: [], index: 0, repeat: 'off' })
  live.current.repeat = repeat

  const current = queue[index] ?? songs[0] ?? idle
  const volumeRef = useRef(volume)
  volumeRef.current = volume

  const shuffleRef = useRef(shuffle)
  shuffleRef.current = shuffle
  const urlOf = (s) => (s.remote ? mediaUrl(s.src) : s.src)

  // How many songs ahead are kept in memory (changeable in Settings).
  const aheadCount = () => { try { const n = Number(localStorage.getItem('tunespace_ahead')); return n >= 1 && n <= 4 ? n : 2 } catch { return 2 } }

  // Upcoming songs are downloaded into memory ahead of time, so each one starts at once even with the screen off.
  const blobs = useRef(new Map())      // song id -> { url } when ready, { ctl } while downloading
  const failedAt = useRef(new Map())   // song id -> when a download last failed (tried again after a few seconds)
  const corsBlocked = useRef(false)    // the browser is not allowed to read the song storage
  const [fast, setFast] = useState('unknown') // unknown | ok | blocked
  const resumeAt = useRef(null)        // where to jump to once the song has loaded
  const pendingPlay = useRef(false)    // the phone refused to start a song by itself; start it at the next chance
  const pauseBy = useRef('')           // who asked for the next pause: 'you', 'lock screen', or 'switch' (changing the source)
  const closing = useRef(false)        // the app is being closed normally (not stopped by the phone)
  const lastSave = useRef(0)
  const aheadLater = useRef(0) // loading ahead, a few seconds after the app went to the background
  const gapTimer = useRef(0) // the pause between two songs, while it lasts
  const loadFails = useRef({ id: null, tries: 0 }) // failed attempts to load the current song
  const autoStart = useRef({ id: null, at: 0, retried: false }) // a song that started by itself with the screen off
  const interrupted = useRef(null)     // { at, id }: the phone stopped the music (a call, another app's sound); carry on when you come back
  const outputChangedAt = useRef(0)    // when headphones / Bluetooth were last connected or removed
  const listen = useRef({ id: null, secs: 0, last: 0, counted: false }) // time really listened to the current song
  const skipStreak = useRef(0)         // songs skipped in a row because they would not load
  const qkeySeq = useRef(0)            // numbers songs you queue, so the same song can be queued twice
  const [toast, setToast] = useState('')
  const toastTimer = useRef(null)
  const say = (msg) => { setToast(msg); clearTimeout(toastTimer.current); toastTimer.current = setTimeout(() => setToast(''), 2500) }
  // A song you added with "Play next" / "Add to queue". These sit right after the current song,
  // play before the rest of the list, and leave the queue once they have played.
  const mark = (s) => ({ ...s, queued: true, qkey: ++qkeySeq.current })
  const queuedEnd = (q, i) => { let j = i + 1; while (j < q.length && q[j].queued) j++; return j } // first index after your queued songs

  const upcoming = (n) => {
    const { queue: q, index: i, repeat: r } = live.current
    const out = []
    for (let k = 1; k <= n; k++) {
      const j = i + k
      const s = j < q.length ? q[j] : r === 'all' ? q[j - q.length] : null
      if (s && s.id !== q[i]?.id && !out.includes(s)) out.push(s)
    }
    return out
  }
  const dropBlob = (id) => {
    const b = blobs.current.get(id)
    if (!b) return
    b.ctl?.abort()
    if (b.url && b.url !== audio.getAttribute('src')) URL.revokeObjectURL(b.url)
    blobs.current.delete(id)
  }
  const trimBlobs = () => { // keep the current and upcoming songs only (less memory, so the phone is less likely to stop the app)
    const { queue: q, index: i } = live.current
    const keep = new Set([q[i]?.id, fade.current?.id, ...upcoming(aheadCount()).map((s) => s.id)])
    for (const id of [...blobs.current.keys()]) if (!keep.has(id)) dropBlob(id)
  }
  const fetchBlob = async (s) => {
    const ctl = new AbortController()
    blobs.current.set(s.id, { ctl })
    try {
      const kept = isCached(s.id) ? await getCached(s.id) : null // on the phone already: no download
      if (kept) {
        if (blobs.current.get(s.id)?.ctl !== ctl) return
        blobs.current.set(s.id, { url: URL.createObjectURL(kept), kept: true })
        trimBlobs()
        ensureAhead()
        return
      }
      if (onPhoneOnly(s)) { blobs.current.delete(s.id); return }
      const res = await fetch(urlOf(s), { signal: ctl.signal })
      if (!res.ok) throw new Error(String(res.status))
      const blob = await res.blob()
      if (blobs.current.get(s.id)?.ctl !== ctl) return // cancelled while downloading
      blobs.current.set(s.id, { url: URL.createObjectURL(blob), blob })
      setFast('ok')
      trimBlobs()
      ensureAhead() // carry on with the song after that
    } catch (e) {
      if (blobs.current.get(s.id)?.ctl === ctl) blobs.current.delete(s.id)
      if (e.name === 'AbortError') return
      if (e instanceof TypeError) {
        // Either the storage does not let the browser read songs (needs the Backblaze CORS setting) or the signal dropped.
        // A request that only asks "is it there?" succeeds in the first case and fails in the second.
        let reachable = false
        try { const probe = new AbortController(); await fetch(urlOf(s), { mode: 'no-cors', signal: probe.signal }); probe.abort(); reachable = true } catch {}
        if (reachable) { corsBlocked.current = true; setFast('blocked'); return }
      }
      failedAt.current.set(s.id, Date.now())
    }
  }
  // Starts downloading the next song that is not in memory yet (one at a time).
  // A song that may only come from the phone's storage now (no downloading ahead in this situation).
  const onPhoneOnly = () => {
    const conn = navigator.connection
    return streamOnly() || corsBlocked.current || conn?.saveData || ['slow-2g', '2g'].includes(conn?.effectiveType)
  }
  const ensureAhead = (force = false) => {
    if ([...blobs.current.values()].some((b) => b.ctl)) return
    if (onPhoneOnly()) { // no downloading ahead: still prepare upcoming songs that are kept on the phone
      const s = upcoming(aheadCount()).find((x) => isCached(x.id) && !blobs.current.has(x.id))
      if (s) fetchBlob(s)
      return
    }
    if (!force && document.visibilityState === 'visible') { // on screen: let the current song finish downloading first
      const len = audio.duration
      if (!len || !isFinite(len)) return
      const got = audio.buffered.length ? audio.buffered.end(audio.buffered.length - 1) : 0
      if (!(got >= len - 2 || audio.currentTime >= len * 0.3)) return
    }
    for (const s of upcoming(aheadCount())) {
      if (!s.src || !s.remote || blobs.current.has(s.id)) continue
      if (Date.now() - (failedAt.current.get(s.id) ?? 0) < 15000) continue
      fetchBlob(s)
      return
    }
  }

  // Remember what is playing, so reopening the app shows the same song at the same spot.
  const saveNow = () => {
    try {
      const { queue: q, index: i, repeat: r } = live.current
      if (!q.length) return
      localStorage.setItem(SAVE_KEY, JSON.stringify({
        queue: q.map((s) => s.id), queued: q.flatMap((s, k) => (s.queued ? [k] : [])),
        base: base.current.map((s) => s.id), index: i, currentId: q[i]?.id,
        time: audio.currentTime || 0, shuffle: shuffleRef.current, repeat: r, volume: volumeRef.current,
        playing: !audio.paused || pendingPlay.current, closed: closing.current, at: Date.now(),
      }))
    } catch {}
  }
  const restore = (all) => {
    const saved = readSaved()
    if (!saved || live.current.queue.length) return
    const byId = new Map(all.map((s) => [s.id, s]))
    const mine = new Set(saved.queued || [])
    const q = [], pos = new Map() // pos: saved position -> new position
    ;(saved.queue || []).forEach((id, k) => {
      const song = byId.get(id)
      if (song) { pos.set(k, q.length); q.push(mine.has(k) ? mark(song) : song) }
    })
    if (!q.length) return
    let i = pos.has(saved.index) && q[pos.get(saved.index)].id === saved.currentId
      ? pos.get(saved.index) : q.findIndex((s) => s.id === saved.currentId)
    if (i < 0) i = 0
    const b = (saved.base || []).map((id) => byId.get(id)).filter(Boolean)
    base.current = b.length ? b : q
    live.current = { ...live.current, queue: q, index: i, repeat: saved.repeat || 'off' }
    setQueue(q); setIndex(i); setShuffle(!!saved.shuffle); setRepeat(saved.repeat || 'off')
    if (typeof saved.volume === 'number') setVolume(saved.volume)
    const s = q[i]
    if (s?.src) {
      resumeAt.current = saved.time || 0; audio.preload = 'metadata'; setDuration(s.dur || 0); setTime(saved.time || 0)
      if (isCached(s.id)) { // stored on this device: use that copy (no waiting for the server, no download)
        getCached(s.id).then((kept) => {
          if (live.current.queue[live.current.index]?.id === s.id && !audio.getAttribute('src')) {
            if (kept) { const url = URL.createObjectURL(kept); blobs.current.set(s.id, { url, kept: true }); audio.src = url } else audio.src = urlOf(s)
          }
          afterRestore(s, saved)
        })
        return
      }
      audio.src = urlOf(s)
    }
    afterRestore(s, saved)
  }
  const afterRestore = (s, saved) => {
    const at = `"${s?.title}" at ${fmtTime(saved.time)}`
    if (saved.playing && !saved.closed) {
      // The music was playing and the app did not close normally: the phone stopped TuneSpace in the background.
      log('APP WAS CLOSED BY THE PHONE while music was playing', `(last seen ${saved.at ? new Date(saved.at).toLocaleTimeString() : '?'}, ${at})`)
      if (s?.src && Date.now() - (saved.at || 0) < 30 * 60 * 1000) { // carry on if it happened in the last 30 minutes
        setSessionInfo(s)
        audio.play().then(() => log('carried on playing after the phone closed the app'))
          .catch(() => setNotice('Your phone closed TuneSpace in the background, so the music stopped. Tap Play to carry on. To stop this, see "Playback log" in Settings.'))
      }
    } else log('app opened', `(${at}, paused)`)
    logDevice()
  }

  // Put `s` into the player: from memory if it was downloaded in advance, otherwise stream it.
  const activate = (s) => {
    if (fade.current && !fade.current.handoff) endFade() // you chose another song: stop the old one fading out
    // Lock screen first: the new song's details and "still playing" are in place before the old song is swapped out.
    setSessionInfo(s)
    setSessionState('playing')
    if (!audio.paused) pauseBy.current = 'switch'
    const hit = blobs.current.get(s.id)
    if (hit?.ctl) dropBlob(s.id) // still downloading: stream it instead of waiting
    audio.preload = 'auto'
    const b = blobs.current.get(s.id)
    audio.src = ((b?.kept || !streamOnly()) && b?.url) || urlOf(s) // a copy kept on the phone is used in every mode
    audio.loop = live.current.repeat === 'one'; audio.volume = volumeRef.current
    setDuration(0); setTime(0)
    trimBlobs()
    ensureAhead()
  }

  const start = (q, i, auto = false) => {
    clearTimeout(gapTimer.current); gapTimer.current = 0 // a new song: no pause still waiting
    live.current = { ...live.current, queue: q, index: i }
    setQueue(q); setIndex(i)
    const s = q[i]
    if (!s) return
    if (!onlineRef.current && !isCached(s.id)) { // offline: go on with the next song that is on this phone
      for (let k = 1; k < q.length; k++) {
        if (i + k >= q.length && live.current.repeat !== 'all') break
        const j = (i + k) % q.length
        if (isCached(q[j].id)) return start(q, j, auto)
      }
      // No more songs on the phone ahead: stop, ready at the first song on the phone (not on a song that cannot play).
      audio.pause(); setPlaying(false); setSessionState('paused'); keepAlive(false)
      const first = q.findIndex((x) => isCached(x.id))
      log('offline', 'played all the songs on this phone in this list')
      if (first < 0) return setNotice('You are offline, and none of these songs are on this phone.')
      cue(q, first)
      say('Played all the songs on this phone. Press play to start again, or turn on Repeat.')
      return
    }
    if (!s.src) {
      audio.pause()
      setNotice('This song has no audio file. Upload it again with “Add songs”.')
      return
    }
    setNotice('')
    if (!blobs.current.get(s.id)?.url && isCached(s.id)) { // kept on the phone: play it from there, no download
      blobs.current.set(s.id, { ctl: new AbortController() })
      getCached(s.id).then((kept) => {
        const still = live.current.queue[live.current.index]?.id === s.id
        if (kept) blobs.current.set(s.id, { url: URL.createObjectURL(kept), kept: true })
        else blobs.current.delete(s.id)
        if (still) begin(s, i, auto)
        else if (!kept) dropBlob(s.id)
      })
      return
    }
    begin(s, i, auto)
  }

  // Makes a song the current one, loaded and paused: pressing Play starts it.
  const cue = (q, i) => {
    live.current = { ...live.current, queue: q, index: i }
    setQueue(q); setIndex(i)
    const s = q[i]
    const ready = () => {
      if (live.current.queue[live.current.index]?.id !== s.id) return
      activate(s)
      setPlaying(false); setSessionState('paused'); saveNow()
    }
    if (!blobs.current.get(s.id)?.url && isCached(s.id)) {
      getCached(s.id).then((kept) => { if (kept) blobs.current.set(s.id, { url: URL.createObjectURL(kept), kept: true }); ready() })
    } else ready()
  }

  // Second half of start(): the song's file is chosen, play it.
  const begin = (s, i, auto) => {
    activate(s)
    const fromMemory = (audio.getAttribute('src') || '').startsWith('blob:')
    if (blobs.current.get(s.id)?.kept) { touchCached(s.id); log('playing from the phone', `"${s.title}" (no download)`) }
    log(auto ? 'next song started by itself' : 'song started', `#${i + 1} "${s.title}" (${fromMemory ? 'from memory' : 'streaming'}, ${s.cover ? 'has a picture' : 'no picture'})`)
    autoStart.current = { id: s.id, at: auto && document.visibilityState === 'hidden' ? Date.now() : 0, retried: false }
    listen.current = { id: s.id, secs: 0, last: 0, counted: false }
    pendingPlay.current = false
    audio.play().catch((e) => {
      log('the phone refused to play', `${e?.name || 'error'} (${fromMemory ? 'from memory' : 'streaming'})`)
      if (live.current.queue[live.current.index]?.id !== s.id) return // another song was chosen meanwhile
      const retry = () => {
        pendingPlay.current = true // play it as soon as the app is opened or Play is pressed
        setPlaying(false)
        setSessionState('paused')
        setNotice(e?.name === 'NotAllowedError' ? 'Your phone paused the music. Tap Play to continue.' : 'Could not start the next song. Tap Play to continue.')
      }
      if (!fromMemory && (e?.name === 'NotSupportedError' || e?.name === 'AbortError')) return // load failure: retried by the error handler
      if (fromMemory && e?.name !== 'AbortError') { // second try: stream the song instead of the in-memory copy
        dropBlob(s.id)
        audio.src = urlOf(s)
        audio.play().then(() => log('second try worked', 'streaming')).catch(retry)
      } else retry()
    })
    setRecent((r) => [s, ...r.filter((x) => x.id !== s.id)].slice(0, 30))
    if (s.remote) send('POST', `/recent/${s.id}`).catch(() => {})
  }

  const toggle = () => {
    const cur = live.current.queue[live.current.index]
    if (!cur || !cur.src) return play(cur || songs[0])
    if (!audio.paused) { pauseBy.current = 'you'; return audio.pause() }
    const broken = !audio.getAttribute('src') || audio.error || audio.networkState === 3
    if (broken) { resumeAt.current = audio.ended ? 0 : audio.currentTime || resumeAt.current || 0; activate(cur) }
    audio.play().catch((e) => {
      // the in-memory copy or the connection failed: reload the song and carry on from the same place
      resumeAt.current = audio.currentTime || 0
      audio.src = urlOf(cur)
      audio.play().catch(() => setNotice(e?.name === 'NotAllowedError' ? 'Your phone blocked playback. Tap Play again.' : 'Could not play. Check your connection and tap Play again.'))
    })
  }

  const play = (s, list = songs) => {
    if (!s) return
    if (!onlineRef.current && !isCached(s.id)) return say(`“${s.title}” is not on this phone. Connect to the internet to play it.`)
    if (!onlineRef.current) list = list.filter((x) => x.id === s.id || isCached(x.id))
    const cur = live.current.queue[live.current.index]
    if (cur && cur.id === s.id && cur.src) return toggle()
    base.current = list
    // Songs you queued and have not heard yet stay queued, right after the new song.
    const { queue: oq, index: oi } = live.current
    const pending = oq.slice(oi + 1, queuedEnd(oq, oi)).filter((x) => x.id !== s.id)
    let q, i
    if (shuffle) { q = [s, ...pending, ...shuffled(list.filter((x) => x.id !== s.id))]; i = 0 }
    else {
      i = Math.max(0, list.findIndex((x) => x.id === s.id))
      q = [...list.slice(0, i + 1), ...pending, ...list.slice(i + 1)]
    }
    start(q, i)
  }

  const next = (auto = false) => {
    let { queue: q, index: i } = live.current
    const r = live.current.repeat
    if (!q.length) return
    if (i + 1 < q.length || r === 'all' || !auto) {
      if (q[i]?.queued && q.length > 1) { q = q.filter((_, k) => k !== i); i -= 1 } // you queued it, it has played: done
      const ni = i + 1 < q.length ? i + 1 : 0 // Next button (or repeat all) wraps to the first song
      if (auto && sleepRef.current?.mode === 'song') { // sleep timer: stop here, with the next song ready
        clearSleep()
        log('sleep timer: stopped after the song')
        live.current = { ...live.current, queue: q, index: ni }
        setQueue(q); setIndex(ni)
        activate(q[ni])
        setPlaying(false); setSessionState('paused'); saveNow(); keepAlive(false)
        return say('Sleep timer: music stopped')
      }
      return start(q, ni, auto)
    }
    // A song finishing on its own at the end of the list: stop, ready at the first song (Play starts the list again).
    audio.pause()
    setPlaying(false); setSessionState('paused'); keepAlive(false)
    log('end of the queue')
    const first = onlineRef.current ? 0 : q.findIndex((x) => isCached(x.id))
    if (first >= 0 && first !== i) cue(q, first)
    else { audio.currentTime = 0; saveNow() }
  }

  const prev = () => {
    const { queue: q, index: i } = live.current
    if (!q.length) return
    if (audio.currentTime > 3) audio.currentTime = 0 // restart first, press again for the previous song
    else start(q, i === 0 ? q.length - 1 : i - 1)
  }

  const seek = (t) => { audio.currentTime = t; setTime(t) }

  const toggleShuffle = () => {
    const on = !shuffle
    setShuffle(on)
    const cur = live.current.queue[live.current.index]
    if (!cur) return
    const { queue: oq, index: oi } = live.current
    const pending = oq.slice(oi + 1, queuedEnd(oq, oi))
    const rest = base.current.filter((x) => x.id !== cur.id)
    let q, i
    if (on) { q = [cur, ...pending, ...shuffled(rest)]; i = 0 }
    else {
      const k = base.current.findIndex((x) => x.id === cur.id)
      q = k < 0 ? [cur, ...pending, ...rest] : [...base.current.slice(0, k), cur, ...pending, ...base.current.slice(k + 1)]
      i = Math.max(0, k)
    }
    setQ(q, i)
  }

  const cycleRepeat = () => setRepeat((r) => (r === 'off' ? 'all' : r === 'all' ? 'one' : 'off'))
  const jump = (i) => start(live.current.queue, i)
  const removeAt = (i) => {
    const { queue: q, index: cur } = live.current
    if (i === cur) return
    const nq = q.filter((_, k) => k !== i)
    setQ(nq, i < cur ? cur - 1 : cur)
  }
  const clearUpcoming = () => {
    const { queue: q, index: cur } = live.current
    setQ(q.slice(0, cur + 1), cur)
  }

  // Replace the queue and make sure the right songs are loaded ahead (important with the screen locked).
  const setQ = (nq, ni) => {
    live.current = { ...live.current, queue: nq, index: ni }
    setQueue(nq); setIndex(ni)
    trimBlobs(); ensureAhead()
  }

  // "Play next" (first = true) or "Add to queue" for one song or a whole list, in that order.
  const enqueue = (items, first = false) => {
    const list = (Array.isArray(items) ? items : [items]).filter((s) => s?.src)
    if (!list.length) return
    const { queue: q, index: i } = live.current
    const n = list.length === 1 ? `“${list[0].title}”` : `${list.length} songs`
    if (!q.length || !q[i]?.src) { // nothing loaded yet: just play them in this order
      base.current = list
      start(list, 0)
      return say(`Playing ${n}`)
    }
    const at = first ? i + 1 : queuedEnd(q, i)
    setQ([...q.slice(0, at), ...list.map(mark), ...q.slice(at)], i)
    say(first ? `${n} will play next` : `Added ${n} to the queue`)
  }
  const playNext = (items) => enqueue(items, true)
  const addToQueue = (items) => enqueue(items, false)

  // Move one of your queued songs up (-1) or down (+1) among your queued songs.
  const moveQueued = (k, dir) => {
    const { queue: q, index: i } = live.current
    const j = k + dir
    if (k <= i || j <= i || !q[k]?.queued || !q[j]?.queued) return
    const nq = [...q]
    ;[nq[k], nq[j]] = [nq[j], nq[k]]
    setQ(nq, i)
  }
  const clearQueued = () => {
    const { queue: q, index: i } = live.current
    setQ([...q.slice(0, i + 1), ...q.slice(queuedEnd(q, i))], i)
  }

  // ---------- Offline: changes wait, the library comes from the phone ----------
  const markOnline = (on) => { onlineRef.current = on; setOnline(on) }
  // Sends a change to the server; without a connection it waits on the phone and goes out later.
  // Resolves to the server's answer, or null when it is waiting.
  const send = (method, path, body) => {
    const call = { PUT: api.put, POST: api.post, DELETE: api.del, PUTJSON: api.putJson }[method]
    return (method === 'PUTJSON' ? call(path, body) : call(path)).catch((e) => {
      if (!isOfflineError(e)) throw e
      queueChange(method, path, body)
      if (onlineRef.current) { markOnline(false); log('offline', 'the server cannot be reached; changes wait on this phone') }
      return null
    })
  }
  useEffect(() => onCacheChange(() => { setKept(new Set(cachedIds())); setPinnedSet(new Set(pinnedIds())) }), [])
  // The library copy on the phone is refreshed whenever something changes.
  useEffect(() => {
    if (!loaded.current) return
    const id = setTimeout(() => saveLibrary({ songs, favs: [...favs], recent, playlists }), 800)
    return () => clearTimeout(id)
  }, [songs, favs, recent, playlists])

  // ---------- Downloads you ask for (never removed automatically) ----------
  const saveCover = async (s) => {
    if (!s?.cover || await hasCover(s.cover)) return
    try { const r = await fetch(mediaUrl(s.cover)); if (r.ok) await putCover(s.cover, await r.blob()) } catch {}
  }
  const dlQueue = useRef([])
  const dlStats = useRef({ done: 0, total: 0, failed: 0 })
  const dlRunning = useRef(false)
  const dlStop = useRef(false)
  const download = (items, quiet = false) => {
    const list = (Array.isArray(items) ? items : [items]).filter((s) => s?.remote && s.src && !isPinned(s.id) && !dlQueue.current.some((q) => q.id === s.id))
    if (!list.length) { if (!quiet) say('Already downloaded'); return }
    if (!onlineRef.current) { setNotice('Downloading needs an internet connection.'); return }
    if (corsBlocked.current) { setNotice('Downloading needs one Backblaze setting first: see “Playing with the screen off” in Settings.'); return }
    dlQueue.current.push(...list)
    dlStats.current.total += list.length
    setDl({ ...dlStats.current })
    if (!dlRunning.current) runDownloads()
  }
  const runDownloads = async () => {
    dlRunning.current = true
    while (dlQueue.current.length && !dlStop.current) {
      const s = dlQueue.current[0]
      let ok = false
      try {
        if (isCached(s.id)) ok = setPinned(s.id, true) // already kept on the phone: just mark it downloaded
        else {
          const blob = blobs.current.get(s.id)?.blob || await fetch(urlOf(s)).then((r) => { if (!r.ok) throw new Error(String(r.status)); return r.blob() })
          ok = await putCached(s, blob, { pin: true })
        }
        if (ok) await saveCover(s)
      } catch {}
      dlQueue.current.shift()
      dlStats.current.done += 1
      if (!ok) dlStats.current.failed += 1
      setDl({ ...dlStats.current })
    }
    const { done, total, failed } = dlStats.current
    if (dlStop.current) say(`Download stopped (${done - failed} of ${total} saved)`)
    else if (total) say(failed ? `Downloaded ${done - failed} of ${total} songs; ${failed} could not be saved` : `Downloaded ${total} song${total === 1 ? '' : 's'}`)
    log('downloads', `${done - failed} of ${total} saved${failed ? `, ${failed} failed` : ''}`)
    dlQueue.current = []; dlStats.current = { done: 0, total: 0, failed: 0 }; dlRunning.current = false; dlStop.current = false
    setDl(null)
  }
  const stopDownloads = () => { dlStop.current = true }
  const removeDownload = (s) => { removeCached(s.id); say(`Removed the download of “${s.title}”`) }
  // Lists kept downloaded: 'favourites' or 'playlist:<id>'. Songs added to them later download automatically.
  const listSongs = (key, lib = { songs, favs, playlists }) => {
    const byId = new Map(lib.songs.map((s) => [s.id, s]))
    const ids = key === 'favourites' ? [...lib.favs] : lib.playlists.find((p) => `playlist:${p.id}` === key)?.song_ids ?? []
    return ids.map((id) => byId.get(id)).filter(Boolean)
  }
  const downloadList = (key) => { setListDownloaded(key, true); download(listSongs(key)) }
  const removeListDownload = (key) => {
    setListDownloaded(key, false)
    const stillWanted = new Set(downloadedLists().flatMap((k) => listSongs(k).map((s) => s.id)))
    listSongs(key).forEach((s) => { if (isPinned(s.id) && !stillWanted.has(s.id)) removeCached(s.id) })
    say('Downloads removed from this phone')
  }
  const isListDownloaded = (key) => downloadedLists().includes(key)

  // ---------- Play counts ("Most played") ----------
  // A play counts once you have really listened for 30 seconds (or half of a song shorter than a minute).
  // Only normal playback adds up: jumping forward does not count as listening.
  const countListening = () => {
    const l = listen.current
    const s = live.current.queue[live.current.index]
    if (!s || l.id !== s.id || l.counted || audio.paused) { l.last = audio.currentTime; return }
    const step = audio.currentTime - l.last
    l.last = audio.currentTime
    if (step > 0 && step < 2) l.secs += step
    const len = audio.duration && isFinite(audio.duration) ? audio.duration : s.dur || 0
    if (l.secs >= (len && len < 60 ? len / 2 : 30)) {
      l.counted = true
      setSongs((list) => list.map((x) => (x.id === s.id ? { ...x, plays: (x.plays || 0) + 1 } : x)))
      if (s.remote) send('POST', `/songs/${s.id}/played`).catch(() => {})
      keepOnPhone(s)
    }
  }

  // A song you listened to is kept on the phone, so the next time it plays without a download.
  const keepOnPhone = (s) => {
    if (!s.remote || !cacheSettings().on) return
    if (isCached(s.id)) return touchCached(s.id)
    const saved = (ok) => { if (ok) { saveCover(s); log('kept on the phone', `"${s.title}": next time it plays without a download`) } }
    const b = blobs.current.get(s.id)
    if (b?.blob) { putCached(s, b.blob).then(saved); return } // already downloaded ahead: nothing extra to fetch
    // It was streamed, so the phone has no copy yet: fetch it once more, quietly, to keep it.
    const conn = navigator.connection
    if (corsBlocked.current || conn?.saveData) return
    fetch(urlOf(s)).then((r) => (r.ok ? r.blob() : null)).then((blob) => (blob ? putCached(s, blob) : false)).then(saved).catch(() => {})
  }

  // ---------- A song that will not load ----------
  // Ask again a few times (each time with a fresh link). If it still fails, skip to the next song instead of
  // stopping the music; if several songs in a row fail, the connection is down, so stop and say so.
  const RETRY_WAIT = [0, 3000, 8000]
  const retryLoad = (why) => {
    const s = live.current.queue[live.current.index]
    if (!s?.src) return
    const f = loadFails.current
    if (f.id !== s.id) { f.id = s.id; f.tries = 0 }
    f.tries += 1
    const at = audio.readyState > 0 ? audio.currentTime : (resumeAt.current ?? 0)
    if (f.tries <= RETRY_WAIT.length) {
      log(`could not load "${s.title}" (${why}), trying again`, `attempt ${f.tries + 1} of ${RETRY_WAIT.length + 1}`)
      setBuffering(true)
      setTimeout(() => {
        if (live.current.queue[live.current.index]?.id !== s.id) return // you moved on meanwhile
        resumeAt.current = at > 0 ? at : null
        pauseBy.current = 'switch'
        dropBlob(s.id)
        const url = urlOf(s)
        audio.src = `${url}${url.includes('?') ? '&' : '?'}try=${f.tries}` // a fresh request, not a cached failure
        audio.play().catch((e) => { if (e?.name === 'NotAllowedError') giveUp(s, e) })
      }, RETRY_WAIT[f.tries - 1])
      return
    }
    f.tries = 0
    const { queue: q, index: i, repeat: r } = live.current
    const more = q.length > 1 && (i + 1 < q.length || r === 'all')
    if (more && skipStreak.current < 2) {
      skipStreak.current += 1
      log(`SKIPPED "${s.title}"`, 'it would not load after several tries (a damaged file, or no connection)')
      say(`Skipped “${s.title}”: it could not be loaded`)
      next(true)
    } else giveUp(s)
  }
  const giveUp = (s, e) => {
    log('stopped', e ? `the phone refused to play (${e.name})` : 'songs would not load; the connection may be down')
    skipStreak.current = 0
    keepAlive(false)
    pendingPlay.current = true // start again as soon as you open the app or press Play
    setBuffering(false); setPlaying(false); setSessionState('paused')
    setNotice(e ? 'Your phone paused the music. Tap Play to continue.' : `Could not load “${s.title}”. Check your connection and tap Play to try again.`)
  }

  // ---------- Equalizer ----------
  const eq = useRef(null)
  const applyEq = () => {
    const e = eq.current, set = eqSettings()
    if (!e) return
    e.bass.gain.value = set.on ? set.bass : 0; e.mid.gain.value = set.on ? set.mid : 0; e.treble.gain.value = set.on ? set.treble : 0
  }
  const startEq = () => { // on the first Play (browsers only allow sound processing after a tap)
    if (!eqAtStart) return
    if (eq.current) { if (eq.current.c.state === 'suspended') eq.current.c.resume().catch(() => {}); return }
    try {
      const AC = window.AudioContext || window.webkitAudioContext
      const c = new AC()
      const src = c.createMediaElementSource(audio)
      const band = (type, frequency) => { const f = c.createBiquadFilter(); f.type = type; f.frequency.value = frequency; if (type === 'peaking') f.Q.value = 0.9; return f }
      const bass = band('lowshelf', 120), mid = band('peaking', 1000), treble = band('highshelf', 7000)
      src.connect(bass); bass.connect(mid); mid.connect(treble); treble.connect(c.destination)
      eq.current = { c, bass, mid, treble }
      applyEq()
      log('equalizer on')
    } catch (e) { log('the equalizer could not start', e?.name || 'error') }
  }
  useEffect(() => {
    const on = () => applyEq()
    window.addEventListener('tunespace-eq', on)
    return () => window.removeEventListener('tunespace-eq', on)
  }, [])

  // ---------- Crossfade ----------
  const endFade = () => {
    const f = fade.current
    if (!f) return
    fade.current = null
    clearInterval(f.timer); clearTimeout(f.giveUp)
    tail.pause(); tail.removeAttribute('src')
    try { tail.load() } catch {}
    audio.volume = volumeRef.current * sleepVolume()
    trimBlobs()
  }
  const stepFade = () => {
    const f = fade.current
    if (!f || f.starting) return
    const p = Math.min(1, (Date.now() - f.t0) / (f.D * 1000))
    const v = volumeRef.current * sleepVolume()
    audio.volume = v * Math.sin((p * Math.PI) / 2) // equal-power curve: the sum sounds equally loud
    tail.volume = v * Math.cos((p * Math.PI) / 2)
    if (p >= 1 || tail.ended) endFade()
  }
  const maybeCrossfade = () => {
    const D = fadeSecs()
    if (!D || fade.current || audio.paused || audio.loop || !canFadeVolume()) return
    const len = audio.duration
    if (!len || !isFinite(len) || len < D * 3) return // very short songs just play through
    const left = len - audio.currentTime
    if (left > D || left < 1) return
    const { queue: q, index: i, repeat: r } = live.current
    if (q.length < 2 || !(i + 1 < q.length || r === 'all')) return // nothing comes next
    if (sleepRef.current?.mode === 'song') return // the sleep timer stops after this song
    const nxt = i + 1 < q.length ? q[i + 1] : q[0]
    if (isCached(nxt?.id) && !blobs.current.get(nxt.id)?.url) return // its phone copy is not ready yet: plain change
    if (sleepRef.current?.mode === 'time' && sleepRef.current.until - Date.now() < D * 1000) return
    const src = audio.getAttribute('src')
    if (!src) return
    const f = { id: q[i].id, D, starting: true }
    fade.current = f
    log('crossfade', `${D} s into the next song`)
    tail.src = src
    tail.volume = audio.volume
    tail.addEventListener('loadedmetadata', () => {
      if (fade.current !== f) return
      try { tail.currentTime = audio.currentTime } catch {}
      tail.play().then(() => {
        if (fade.current !== f) { tail.pause(); return }
        if (Math.abs(tail.currentTime - audio.currentTime) > 0.3) { try { tail.currentTime = audio.currentTime } catch {} }
        clearTimeout(f.giveUp)
        // The old song carries on in the helper; the main player moves to the next song (queue rules,
        // lock-screen details, loading ahead all work exactly as for a normal song change).
        f.starting = false; f.handoff = true
        next(true)
        f.handoff = false
        if (fade.current !== f) return
        audio.volume = 0
        f.t0 = Date.now()
        f.timer = setInterval(stepFade, 50)
      }).catch((e) => { log('crossfade skipped', e?.name || 'error'); if (fade.current === f) endFade() })
    }, { once: true })
    f.giveUp = setTimeout(() => { if (fade.current === f && f.starting) { log('crossfade skipped', 'the old song took too long to load'); endFade() } }, 2500)
  }

  // ---------- Sleep timer ----------
  const clearSleep = () => { sleepRef.current = null; setSleepState(null) }
  const sleepVolume = () => { // the last 15 seconds before the timer stops the music get quieter
    const sl = sleepRef.current
    if (sl?.mode !== 'time') return 1
    const left = (sl.until - Date.now()) / 1000
    return left >= 15 ? 1 : Math.max(0, left / 15)
  }
  const stopForSleep = () => {
    clearSleep()
    endFade()
    if (!audio.paused) { pauseBy.current = 'sleep timer'; audio.pause() }
    keepAlive(false)
    pendingPlay.current = false
    audio.volume = volumeRef.current
    log('sleep timer: music stopped')
    say('Sleep timer: music stopped')
  }
  const checkSleep = () => {
    const sl = sleepRef.current
    if (!sl) return
    if (sl.mode === 'song') { // "after this song" while repeating one song: stop at its end
      if (audio.loop && audio.duration - audio.currentTime < 0.6) stopForSleep()
      return
    }
    if (Date.now() >= sl.until) return stopForSleep()
    if (!fade.current && !audio.paused) audio.volume = volumeRef.current * sleepVolume()
  }
  // minutes, 'song' (after this song) or null (off)
  const setSleep = (v) => {
    const sl = v == null ? null : v === 'song' ? { mode: 'song' } : { mode: 'time', until: Date.now() + v * 60000 }
    sleepRef.current = sl; setSleepState(sl)
    if (!fade.current) audio.volume = volumeRef.current
    log(sl ? `sleep timer set: ${v === 'song' ? 'after this song' : `${v} min`}` : 'sleep timer off')
    say(!sl ? 'Sleep timer off' : v === 'song' ? 'Music will stop after this song' : `Music will stop in ${v} minutes`)
  }
  useEffect(() => { // also checked every second, in case the song is paused or loading
    if (!sleep) return
    const id = setInterval(() => { checkSleep(); setTick((t) => t + 1) }, 1000)
    return () => clearInterval(id)
  }, [sleep])
  const sleepLeft = sleep?.mode === 'time' ? Math.max(0, Math.ceil((sleep.until - Date.now()) / 1000)) : null
  const toggleFav = (id) => {
    if (!id) return
    const has = favs.has(id)
    setFavs((f) => { const n = new Set(f); has ? n.delete(id) : n.add(id); return n })
    if (!songs.find((s) => s.id === id)?.remote) return
    const call = send(has ? 'DELETE' : 'PUT', `/favourites/${id}`)
    if (!has && downloadedLists().includes('favourites')) download(songs.find((s) => s.id === id)) // keep Favourites downloaded
    call.catch((e) => {
      setFavs((f) => { const n = new Set(f); has ? n.add(id) : n.delete(id); return n })
      setNotice(`Could not update favourites: ${e.message}`)
    })
  }

  // Upload audio files to the TuneSpace server (saved permanently in the backend's data folder).
  const addFiles = async (files) => {
    if (!online) return setNotice('Adding songs needs an internet connection.')
    const added = []
    const failed = []
    const skipped = []
    setUploading({ done: 0, total: files.length })
    for (const [n, f] of files.entries()) {
      try {
        if (!/\.(mp3|wav|flac|m4a|ogg|opus|aac)$/i.test(f.name)) throw new Error('not a supported audio type')
        if (f.size > MAX_MB * 1024 * 1024) throw new Error(`larger than ${MAX_MB} MB`)
        const digest = await sha256Hex(f)
        if (digest) { // already in the library? then do not upload it again
          const r = await api.get(`/songs/duplicate-check?sha256=${digest}&size=${f.size}`).catch(() => null)
          if (r?.duplicate) { skipped.push(`${f.name} (as “${r.duplicate.title}”)`); continue }
        }
        const local = URL.createObjectURL(f)
        const dur = await readDuration(local)
        URL.revokeObjectURL(local)
        const name = f.name.replace(/\.[^.]+$/, '')
        const [artist, title] = name.includes(' - ') ? name.split(/ - (.+)/) : ['', name]
        const fd = new FormData()
        fd.append('file', f)
        fd.append('title', title)
        if (artist) fd.append('artist', artist)
        fd.append('duration', String(dur))
        added.push(fromApi(await api.upload('/songs/upload', fd)))
      } catch (e) {
        if (e.status === 409 && e.detail?.code === 'similar') {
          // The same song from a different file? Ask; the server is holding the file, so nothing is sent again.
          const { token, match, new: mine } = e.detail
          const yes = window.confirm(`“${mine.title}” looks like a song already in your library:\n\n“${match.title}” by ${match.artist}${match.duration ? ` (${fmtTime(match.duration)})` : ''}\n\nUpload it anyway?`)
          try {
            if (yes) { const s = await api.post(`/songs/upload/confirm/${token}`); added.push(fromApi(s)) }
            else { await api.del(`/songs/upload/${token}`); skipped.push(`${f.name} (looks like “${match.title}”)`) }
          } catch (err) { failed.push(`${f.name} (${err.message})`) }
        } else if (e.status === 409) skipped.push(`${f.name} (${e.message.replace(/^Already in your library /, '')})`)
        else failed.push(`${f.name} (${e.message})`)
      } finally {
        setUploading({ done: n + 1, total: files.length })
      }
    }
    setUploading(null)
    if (added.length) setSongs((prev) => [...prev.filter((s) => s.remote), ...added])
    let msg = failed.length ? `Could not upload: ${failed.join('; ')}` : ''
    if (skipped.length) msg += ` Skipped ${skipped.length} song${skipped.length === 1 ? '' : 's'} already in your library: ${skipped.join('; ')}.`
    const localOnly = added.filter((s) => s.storage === 'local').length
    if (localOnly) {
      const st = await api.get('/storage').catch(() => null)
      if (st?.cloud_enabled) msg += ` ${localOnly} song(s) were saved on the server computer only because cloud storage is full or unreachable.`
    }
    setNotice(msg.trim())
  }

  const deleteSong = async (id) => {
    if (!onlineRef.current) return setNotice('Deleting songs needs an internet connection.')
    removeCached(id)
    try {
      try {
        await api.del(`/songs/${id}`)
      } catch (e) {
        // 502 = the cloud file could not be deleted. The song is still in TuneSpace; the user may force-remove it.
        if (e.status !== 502 || !window.confirm(`${e.message}\n\nRemove the song from TuneSpace anyway? Its file will stay in Backblaze until you delete it there.`)) throw e
        await api.del(`/songs/${id}?force=true`)
      }
    } catch (e) { return setNotice(`Could not delete: ${e.message}`) }
    dropBlob(id)
    const cur = live.current.queue[live.current.index]
    if (cur?.id === id) {
      audio.pause(); audio.removeAttribute('src')
      live.current = { ...live.current, queue: [], index: 0 }
      setQueue([]); setIndex(0)
    } else {
      const { queue: q, index: ci } = live.current
      if (q.some((s) => s.id === id)) {
        const before = q.slice(0, ci).filter((s) => s.id === id).length
        setQ(q.filter((s, k) => k === ci || s.id !== id), ci - before)
      }
    }
    base.current = base.current.filter((s) => s.id !== id)
    setSongs((p) => p.filter((s) => s.id !== id))
    setRecent((p) => p.filter((s) => s.id !== id))
    setFavs((f) => { const n = new Set(f); n.delete(id); return n })
    setPlaylists((l) => l.map((p) => ({ ...p, song_ids: p.song_ids.filter((i) => i !== id) })))
  }

  // Edit a song's details and picture, then refresh everything that shows it.
  const refreshSongs = async () => {
    const list = (await api.get('/songs')).map(fromApi)
    const byId = new Map(list.map((s) => [s.id, s]))
    const upd = (s) => byId.get(s.id) ?? s
    const updQ = (s) => (byId.has(s.id) ? { ...byId.get(s.id), queued: s.queued, qkey: s.qkey } : s)
    setSongs(list)
    live.current = { ...live.current, queue: live.current.queue.map(updQ) }
    setQueue((q) => q.map(updQ)); setRecent((r) => r.map(upd))
    base.current = base.current.map(upd)
  }
  const saveSong = async (id, fields, coverBlob, wholeAlbum) => {
    if (!onlineRef.current) throw new Error('Editing songs needs an internet connection.')
    await api.patch(`/songs/${id}`, fields)
    if (coverBlob) {
      const fd = new FormData()
      fd.append('file', coverBlob, 'cover.jpg')
      fd.append('apply_to_album', String(wholeAlbum))
      await api.putForm(`/songs/${id}/cover`, fd)
    }
    await refreshSongs()
  }
  const removeCover = async (id) => {
    try { await api.del(`/songs/${id}/cover`); await refreshSongs() } catch (e) { setNotice(`Could not remove the picture: ${e.message}`) }
  }

  // Playlists (saved on the server).
  const swap = (p) => setPlaylists((l) => l.map((x) => (x.id === p.id ? p : x)))
  // Your own playlist picture (shrunk on this device first, like song pictures).
  const setPlaylistCover = async (id, file) => {
    if (!onlineRef.current) return setNotice('Changing a picture needs an internet connection.')
    try {
      const fd = new FormData()
      fd.append('file', await resize(file), 'cover.jpg')
      swap(await api.putForm(`/playlists/${id}/cover`, fd))
    } catch (e) { setNotice(`Could not change the picture: ${e.message}`) }
  }
  const removePlaylistCover = async (id) => {
    if (!onlineRef.current) return setNotice('Changing a picture needs an internet connection.')
    try { swap(await api.del(`/playlists/${id}/cover`)) } catch (e) { setNotice(`Could not remove the picture: ${e.message}`) }
  }
  // Play a list in random order, starting with a random song.
  const shufflePlay = (list) => {
    const playable = onlineRef.current ? list : list.filter((s) => isCached(s.id))
    if (!playable.length) return
    play(playable[Math.floor(Math.random() * playable.length)], playable)
    if (!live.current.shuffle && !shuffle) toggleShuffle()
  }
  const createPlaylist = async (name, songId) => {
    if (!onlineRef.current) return setNotice('Creating a playlist needs an internet connection.')
    try {
      let p = await api.send('/playlists', { name })
      if (songId) p = await api.put(`/playlists/${p.id}/songs/${songId}`)
      setPlaylists((l) => [...l, p])
      return p
    } catch (e) { setNotice(`Could not create the playlist: ${e.message}`) }
  }
  const renamePlaylist = (id, name) => (!onlineRef.current ? setNotice('Renaming a playlist needs an internet connection.') : api.patch(`/playlists/${id}`, { name }).then(swap).catch((e) => setNotice(`Could not rename: ${e.message}`)))
  const deletePlaylist = (id) => (!onlineRef.current ? setNotice('Deleting a playlist needs an internet connection.') : api.del(`/playlists/${id}`).then(() => { setPlaylists((l) => l.filter((x) => x.id !== id)); setListDownloaded(`playlist:${id}`, false) }).catch((e) => setNotice(`Could not delete: ${e.message}`)))
  const addToPlaylist = (id, songId) => {
    if (downloadedLists().includes(`playlist:${id}`)) download(songs.find((s) => s.id === songId)) // keep it downloaded
    return send('PUT', `/playlists/${id}/songs/${songId}`)
      .then((p) => (p ? swap(p) : setPlaylists((l) => l.map((x) => (x.id === id && !x.song_ids.includes(songId) ? { ...x, song_ids: [...x.song_ids, songId] } : x)))))
      .catch((e) => setNotice(`Could not add the song: ${e.message}`))
  }
  const orderSave = useRef({})
  const movePlaylistSong = (id, from, to) => {
    const p = playlists.find((x) => x.id === id)
    if (!p || from === to || to < 0 || to >= p.song_ids.length) return
    const ids = [...p.song_ids]
    const [moved] = ids.splice(from, 1)
    ids.splice(to, 0, moved)
    setPlaylists((l) => l.map((x) => (x.id === id ? { ...x, song_ids: ids } : x)))
    const o = (orderSave.current[id] ??= { timer: 0, version: 0 })
    const version = ++o.version
    clearTimeout(o.timer)
    o.timer = setTimeout(() => {
      send('PUTJSON', `/playlists/${id}/order`, { song_ids: ids })
        .then((saved) => { if (saved && version === o.version) swap(saved) }) // a newer move is on its way: keep that one
        .catch((e) => {
          if (version !== o.version) return
          setNotice(`Could not save the new order: ${e.message}`)
          api.get('/playlists').then(setPlaylists).catch(() => {}) // show what the server really has
        })
    }, 800)
  }
  const removeFromPlaylist = (id, songId) => send('DELETE', `/playlists/${id}/songs/${songId}`)
    .then((p) => (p ? swap(p) : setPlaylists((l) => l.map((x) => (x.id === id ? { ...x, song_ids: x.song_ids.filter((n) => n !== songId) } : x)))))
    .catch((e) => setNotice(`Could not remove the song: ${e.message}`))

  // Stop the music if the app closes (for example after logging out).
  useEffect(() => () => { audio.pause(); audio.removeAttribute('src') }, [])

  // Fetches the whole library from the server (after sending any changes that waited offline).
  const syncing = useRef(null)
  const fromServer = () => (syncing.current ??= loadFromServer().finally(() => { syncing.current = null }))
  const loadFromServer = async () => {
    await sendWaiting(api)
    const list = await api.get('/songs')
    const [favList, recList, pls] = await Promise.all([api.get('/favourites'), api.get('/recent'), api.get('/playlists')])
    const mapped = list.map(fromApi)
    const favIds = new Set(favList.map((s) => s.id))
    setSongs(mapped); setFavs(favIds); setRecent(recList.map(fromApi)); setPlaylists(pls)
    loaded.current = true
    markOnline(true)
    setConnecting(false)
    sendWaiting(api).catch(() => {}) // changes made while the server was waking up
    tidyCache(mapped).catch(() => {})
    // Downloaded playlists and Favourites stay up to date: songs added since get downloaded now.
    const lib = { songs: mapped, favs: favIds, playlists: pls }
    for (const key of downloadedLists()) {
      if (key.startsWith('playlist:') && !pls.some((p) => `playlist:${p.id}` === key)) { setListDownloaded(key, false); continue }
      download(listSongs(key, lib), true)
    }
    return mapped
  }
  // Back online: refresh the song-link token, send waiting changes, and reload the library.
  const reconnect = async () => {
    try {
      const { media_token } = await api.post('/auth/media-token')
      saveAuth({ ...getAuth(), media_token })
      const mapped = await fromServer()
      log('back online', 'changes made offline were sent')
      return mapped
    } catch { return null }
  }
  useEffect(() => {
    const tryAgain = () => { if (!onlineRef.current) reconnect() }
    window.addEventListener('online', tryAgain)
    const id = setInterval(tryAgain, 30000) // the phone may say "online" while the server is still unreachable
    return () => { window.removeEventListener('online', tryAgain); clearInterval(id) }
  }, [])

  // How long starting took on this device (in the Playback log), to tell the app's part from the phone's.
  useEffect(() => {
    const id = setTimeout(() => {
      try {
        const nav = performance.getEntriesByType('navigation')[0]
        const first = performance.getEntriesByName('first-contentful-paint')[0]
        log('startup', `page ready at ${Math.round(nav?.responseEnd ?? 0)} ms, first picture at ${first ? Math.round(first.startTime) : '?'} ms, app ready at ${Math.round(appReadyAt)} ms (counted from when Chrome began opening the page; Android starting Chrome comes before that)`)
      } catch {}
    }, 2000)
    return () => clearTimeout(id)
  }, [])

  // Opening the app: show the library saved on this device at once (stored songs play straight away), and fetch
  // the latest from the server in the background. On free hosting the server may need up to a minute to wake up.
  useEffect(() => {
    const lib = loadLibrary()
    const fromDevice = !!lib?.songs?.length
    if (fromDevice) {
      setSongs(lib.songs); setFavs(new Set(lib.favs)); setRecent(lib.recent || []); setPlaylists(lib.playlists || [])
      loaded.current = true
      markOnline(false)
      setConnecting(true)
      restore(lib.songs)
      // The song you were last on may not be on this device: start ready at one that is.
      const { queue: q, index: i } = live.current
      if (q.length && !isCached(q[i]?.id)) {
        const inQueue = q.findIndex((x) => isCached(x.id))
        if (inQueue >= 0) cue(q, inQueue)
        else {
          const onPhone = lib.songs.filter((x) => isCached(x.id))
          if (onPhone.length) { base.current = onPhone; cue(onPhone, 0) }
        }
      }
      log('opened', `with the library saved on this device (${cachedIds().length} songs can play now); connecting to the server`)
    }
    fromServer()
      .then((mapped) => {
        restore(mapped) // only does something when nothing was restored from the device copy
        if (fromDevice) log('connected', 'the library is up to date; every song can play')
        // Open the connection to the song storage early, so the first song starts sooner.
        api.get('/storage').then((i) => {
          if (!i.cloud_host || document.querySelector('link[data-songs-host]')) return
          const l = document.createElement('link')
          l.rel = 'preconnect'; l.href = `https://${i.cloud_host}`; l.dataset.songsHost = '1'
          document.head.appendChild(l)
        }).catch(() => {})
      })
      .catch(() => {
        setConnecting(false)
        if (!fromDevice) return setNotice('Cannot reach the TuneSpace server. Check your connection and refresh.')
        log('offline', `the server cannot be reached (${cachedIds().length} songs can play from this device)`)
      })
  }, [])

  useEffect(() => {
    const on = {
      timeupdate: () => {
        // On screen only: updating the time redraws the app, which is wasted work while another app is in front
        // (and can make the music stutter while that app is starting). The lock screen keeps its own position.
        if (document.visibilityState !== 'hidden') setTime(audio.currentTime)
        countListening()
        stepFade(); maybeCrossfade(); checkSleep()
        ensureAhead()
        if (Date.now() - lastSave.current > 3000) { lastSave.current = Date.now(); saveNow() }
      },
      loadedmetadata: () => {
        setDuration(audio.duration || 0)
        if (resumeAt.current != null) { // reopening the app: jump back to where the song was
          try { audio.currentTime = resumeAt.current } catch {}
          setTime(resumeAt.current); resumeAt.current = null
        }
        syncPosition(audio)
      },
      play: () => { if (gapTimer.current && !audio.ended) { clearTimeout(gapTimer.current); gapTimer.current = 0 } interrupted.current = null; startEq(); keepAlive(true); pendingPlay.current = false; pauseBy.current = ''; setPlaying(true); setSessionState('playing'); syncPosition(audio) },
      pause: () => {
        // A song reaching its end also fires "pause". The next song starts straight away, so the lock screen
        // keeps saying "playing"; otherwise the phone may remove the media notification in between.
        if (audio.ended) return
        const by = pauseBy.current
        pauseBy.current = ''
        if (by === 'switch') return // only the song changed; "play" follows straight away
        if (audio.error) return // a load error: being retried (see retryLoad)
        endFade()
        const cur = live.current.queue[live.current.index]
        const a = autoStart.current
        const fresh = !by && a.id === cur?.id && a.at && Date.now() - a.at < 15000 && document.visibilityState === 'hidden'
        if (fresh && !a.retried) {
          // Chrome on some phones stops a song that starts by itself while the screen is off. Try once to carry on.
          a.retried = true
          log('PAUSED BY THE PHONE right after the song started', `${((Date.now() - a.at) / 1000).toFixed(1)} s in [${playerState(audio)}]; trying to carry on`)
          audio.play()
            .then(() => log('carried on after the phone paused the new song'))
            .catch((e) => {
              log('the phone refused to carry on', e?.name || 'error')
              keepAlive(false)
              setPlaying(false); setSessionState('paused'); saveNow()
            })
          return
        }
        keepAlive(false) // a real pause: let the phone know the music has stopped
        // Stopped by the phone (a call, another app's sound): carry on when you come back to the app.
        // Never after you paused it yourself, and never when headphones or Bluetooth were just removed (see onDevice).
        interrupted.current = !by && cur ? { at: Date.now(), id: cur.id } : null
        log(by ? `paused by ${by}` : 'PAUSED BY THE PHONE', by ? `at ${fmtTime(audio.currentTime)}` :
          `at ${fmtTime(audio.currentTime)} [${playerState(audio)}] (if not at the start of a song: another app, a call or notification, or headphones / Bluetooth)`)
        setPlaying(false); setSessionState('paused'); syncPosition(audio); saveNow()
      },
      seeked: () => syncPosition(audio),
      ended: () => {
        log('song finished')
        const g = gapSecs()
        if (!g) return next(true)
        clearTimeout(gapTimer.current) // a short silence, then the next song
        gapTimer.current = setTimeout(() => { gapTimer.current = 0; next(true) }, g * 1000)
      },
      waiting: () => { setBuffering(true); if (!audio.seeking) log('waiting for the song to load', `at ${fmtTime(audio.currentTime)}`) },
      playing: () => {
        setBuffering(false)
        setSessionState('playing'); syncPosition(audio) // the lock screen always matches what is really playing
        skipStreak.current = 0
        if (loadFails.current.id === live.current.queue[live.current.index]?.id) loadFails.current.tries = 0
        if (audio.currentTime < 1) log('playing', `[${playerState(audio)}] lock screen: ${navigator.mediaSession?.playbackState ?? 'n/a'}`)
      },
      canplay: () => setBuffering(false),
      error: () => {
        const src = audio.getAttribute('src') || ''
        const s = live.current.queue[live.current.index]
        log('player error', `code ${audio.error?.code ?? '?'} (${src.startsWith('blob:') ? 'from memory' : 'streaming'})`)
        if (src.startsWith('blob:') && s) { // the in-memory copy failed: stream the song instead
          const t = audio.currentTime
          dropBlob(s.id)
          audio.src = urlOf(s); try { audio.currentTime = t } catch {}
          audio.play().catch((e) => { log('the phone refused to play', e?.name || 'error'); pendingPlay.current = true })
          return
        }
        if (src) retryLoad(`error ${audio.error?.code ?? '?'}`)
      },
    }
    Object.entries(on).forEach(([e, f]) => audio.addEventListener(e, f))
    const onVisibility = () => {
      log(document.visibilityState === 'hidden' ? 'screen locked / app hidden' : 'app visible again')
      if (document.visibilityState === 'hidden') {
        saveNow()
        // Load ahead a few seconds later, not while the other app is starting (unless this song is about to end).
        clearTimeout(aheadLater.current)
        const left = (audio.duration || 0) - audio.currentTime
        aheadLater.current = setTimeout(() => ensureAhead(true), left > 0 && left < 15 ? 0 : AHEAD_DELAY_HIDDEN)
      } else {
        clearTimeout(aheadLater.current)
        setTime(audio.currentTime); setDuration(audio.duration || 0) // the time display catches up at once
        setPlaying(!audio.paused) // back on screen: show what is really happening
        if (audio.ended && !audio.loop && !gapTimer.current) next(true) // the song ended while the phone had paused the page: carry on
        else if (pendingPlay.current && audio.paused) audio.play().catch(() => {}) // the phone refused earlier: try again now
        else if (interrupted.current && audio.paused) {
          // Back after a call: carry on. Waits a moment, because the phone reports a headphone change only once the
          // app is on screen again, and the music must never jump to the loudspeaker.
          const i = interrupted.current
          setTimeout(() => {
            if (interrupted.current !== i || !audio.paused || document.visibilityState === 'hidden') return
            interrupted.current = null
            const cur = live.current.queue[live.current.index]
            if (cur?.id !== i.id || Date.now() - i.at > RESUME_WITHIN) return
            if (outputChangedAt.current > i.at - 3000) return log('not carrying on', 'headphones or Bluetooth changed while the music was stopped')
            log('carrying on after the interruption', `(stopped ${Math.round((Date.now() - i.at) / 1000)} s ago)`)
            audio.play().catch((e) => log('could not carry on', e?.name || 'error'))
          }, 700)
        }
        ensureAhead()
      }
    }
    const online = () => ensureAhead()
    // Headphones or Bluetooth connected / removed. If that is what stopped the music, it must not start again by itself.
    const onDevice = () => { outputChangedAt.current = Date.now() }
    navigator.mediaDevices?.addEventListener?.('devicechange', onDevice)
    // The silent keep-alive (Android) must keep running while music plays, or the phone may drop the media
    // notification at the next song change. If the phone stops it on its own, start it again.
    const onKeepPause = () => setTimeout(() => {
      if (!audio.paused && keep.paused && keepAliveOn()) { log('keep-alive was stopped by the phone', 'starting it again'); keepAlive(true) }
    }, 1500)
    keep.addEventListener('pause', onKeepPause)
    document.addEventListener('visibilitychange', onVisibility)
    const onPageHide = () => { closing.current = true; log('app closed'); saveNow() }
    const onPageShow = (e) => { if (e.persisted) closing.current = false }
    const onFreeze = () => log('the phone froze the app')
    const onResume = () => log('the phone woke the app up')
    window.addEventListener('pagehide', onPageHide)
    window.addEventListener('pageshow', onPageShow)
    document.addEventListener('freeze', onFreeze)
    document.addEventListener('resume', onResume)
    window.addEventListener('online', online)
    return () => {
      Object.entries(on).forEach(([e, f]) => audio.removeEventListener(e, f))
      document.removeEventListener('visibilitychange', onVisibility); window.removeEventListener('pagehide', onPageHide); window.removeEventListener('pageshow', onPageShow)
      document.removeEventListener('freeze', onFreeze); document.removeEventListener('resume', onResume); window.removeEventListener('online', online)
      navigator.mediaDevices?.removeEventListener?.('devicechange', onDevice); keep.removeEventListener('pause', onKeepPause)
    }
  }, [])
  useEffect(() => { audio.volume = volume }, [volume])
  useEffect(() => { saveNow() }, [queue, index, shuffle, repeat, volume])

  // If a song freezes for about 10 seconds (weak signal), reconnect and carry on from the same spot.
  useEffect(() => {
    let lastTime = -1, frozen = 0
    const id = setInterval(() => {
      const el = audio
      if (!el.getAttribute('src') || el.paused || el.ended) { frozen = 0; lastTime = el.currentTime; return }
      frozen = el.currentTime === lastTime && el.readyState < 3 ? frozen + 1 : 0
      lastTime = el.currentTime
      if (frozen === 2 && el.readyState === 0) {
        frozen = 0
        retryLoad('nothing arrived') // not a single byte yet: ask again with a fresh link
      } else if (frozen === 2) {
        // Gentle first: ask for the same spot again. Unlike a reload, this never stops the music.
        log('song stuck (weak signal?), asking again', `at ${fmtTime(el.currentTime)}`)
        try { el.currentTime = el.currentTime } catch {}
      } else if (frozen === 3) {
        // Still stuck: reconnect from the same spot. A reload pauses the player for a moment, so it is restarted.
        log('song still stuck, reconnecting', `at ${fmtTime(el.currentTime)}`)
        const s = live.current.queue[live.current.index]
        resumeAt.current = el.currentTime
        pauseBy.current = 'switch'
        try {
          if (s) { dropBlob(s.id); el.src = urlOf(s) } else el.load()
          el.play().catch((e) => {
            log('the phone refused to play', `${e?.name || 'error'} after reconnecting`)
            pendingPlay.current = true
            setPlaying(false)
            setSessionState('paused')
            setNotice('The connection dropped and the song stopped. Tap Play to continue.')
          })
        } catch {}
      } else if (frozen === 5) {
        setNotice('The connection is weak, so the song keeps pausing. It will carry on when the signal improves.')
      }
    }, 5000)
    return () => clearInterval(id)
  }, [])
  useEffect(() => { audio.loop = repeat === 'one' }, [repeat])

  // Lock-screen / notification buttons. Registered ONCE, so they never disappear between songs;
  // they always call the newest version of the player functions.
  const actions = useRef({})
  actions.current = { toggle, prev, next, seek }
  useEffect(() => {
    if (!('mediaSession' in navigator)) return
    const a = () => actions.current
    const h = {
      play: () => { log('lock screen: play'); if (audio.paused) a().toggle() },
      pause: () => { pauseBy.current = 'lock screen'; audio.pause() },
      stop: () => { pauseBy.current = 'lock screen'; audio.pause(); audio.currentTime = 0 },
      previoustrack: () => { log('lock screen: previous'); a().prev() },
      nexttrack: () => { log('lock screen: next'); a().next(false) },
      seekto: (d) => a().seek(d.seekTime),
      seekbackward: (d) => a().seek(Math.max(0, audio.currentTime - (d.seekOffset || 10))),
      seekforward: (d) => a().seek(Math.min(audio.duration || 0, audio.currentTime + (d.seekOffset || 10))),
    }
    Object.entries(h).forEach(([k, f]) => { try { navigator.mediaSession.setActionHandler(k, f) } catch {} })
  }, [])
  // Song details also change after editing a song or reopening the app.
  useEffect(() => { if (current?.id) setSessionInfo(current) }, [current?.id, current?.cover, current?.title, current?.artist])

  const value = {
    songs, current, playing, favs, recent, queue, index, shuffle, repeat, volume, time, duration, notice, queueOpen, uploading, online, buffering, deleteSong, refreshSongs, nowOpen, setNowOpen, fastSwitch: fast, editing, setEditing, saveSong, removeCover, playlists, createPlaylist, renamePlaylist, deletePlaylist, addToPlaylist, removeFromPlaylist, movePlaylistSong, setPlaylistCover, removePlaylistCover, shufflePlay,
    connecting, kept, pinned, dl, download, stopDownloads, removeDownload, downloadList, removeListDownload, isListDownloaded, reconnect,
    play, toggle, next: () => next(false), prev, seek, toggleShuffle, cycleRepeat, setVolume, jump, removeAt, clearUpcoming,
    playNext, addToQueue, moveQueued, clearQueued, toast, say, sleep, sleepLeft, setSleep,
    toggleFav, addFiles, setNotice, setQueueOpen,
  }
  return <PlayerCtx.Provider value={value}>{children}</PlayerCtx.Provider>
}
