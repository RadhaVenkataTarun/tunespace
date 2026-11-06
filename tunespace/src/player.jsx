import { createContext, useContext, useEffect, useRef, useState } from 'react'
import { songs as preview } from './data'
import { api, API_ORIGIN, mediaUrl } from './api'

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
    a.onloadedmetadata = () => res(Math.round(a.duration) || 0)
    a.onerror = () => res(0)
    a.src = url
  })

const idle = { id: 0, title: 'Nothing playing', artist: 'Add songs to begin', album: '', genre: '', dur: 0, hue: 260 }
const fromApi = (s) => ({
  id: s.id, title: s.title, artist: s.artist, album: s.album, genre: s.genre, dur: s.duration,
  hue: hueOf(s.title + s.artist), src: s.audio_url ? API_ORIGIN + s.audio_url : null, remote: true, storage: s.storage,
  cover: s.cover_url ? API_ORIGIN + s.cover_url : null,
})

// iPhones and iPads only let a player start by itself (next song) if that very player was started by a tap,
// so they use one player. Other phones and computers use three, which makes the next song instant.
const SINGLE = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)

// Tells the phone's lock screen / notification how far into the song we are.
const syncPosition = (a) => {
  try {
    if (a.duration && isFinite(a.duration)) navigator.mediaSession?.setPositionState?.({ duration: a.duration, position: Math.min(a.currentTime, a.duration), playbackRate: a.playbackRate || 1 })
  } catch {}
}

export function PlayerProvider({ children }) {
  // Three audio players take turns: one plays, one has the NEXT song already loaded so it starts instantly,
  // and one is used to warm up a song while you hover over it. `audio` always means the one playing right now.
  const [engine] = useState(() => {
    const pool = Array.from({ length: SINGLE ? 1 : 3 }, () => new Audio())
    const st = { i: 0, pinned: null }
    pool.forEach((el) => { el.preload = 'auto'; el.songId = null; el.lastUse = 0 })
    const audio = new Proxy({}, {
      get: (_, k) => { const el = pool[st.i]; const v = el[k]; return typeof v === 'function' ? v.bind(el) : v },
      set: (_, k, v) => { pool[st.i][k] = v; return true },
    })
    return { pool, st, audio }
  })
  const { pool, st, audio } = engine
  const [songs, setSongs] = useState(preview)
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
  const [online, setOnline] = useState(false)
  const [uploading, setUploading] = useState(null)
  const [playlists, setPlaylists] = useState([])
  const [editing, setEditing] = useState(null)
  const [nowOpen, setNowOpen] = useState(false)
  const [queueOpen, setQueueOpen] = useState(false)
  const base = useRef(preview) // original (unshuffled) order of the active list
  const live = useRef({ queue: [], index: 0, repeat: 'off' })
  live.current.repeat = repeat

  const current = queue[index] ?? songs[0] ?? idle
  const volumeRef = useRef(volume)
  volumeRef.current = volume

  const urlOf = (s) => (s.remote ? mediaUrl(s.src) : s.src)
  const holder = (s) => pool.find((el) => el.songId === s.id)
  const load = (el, s, mode) => { el.songId = s.id; el.preload = mode; el.src = urlOf(s) }
  const pickIdle = () => pool.filter((el, k) => k !== st.i && el !== st.pinned).sort((a, b) => a.lastUse - b.lastUse)[0]

  // Start downloading a song in a spare player so it is ready when needed.
  const prefetch = (s, mode, pin = false) => {
    if (!s?.src) return
    let el = holder(s)
    if (!el) { el = pickIdle(); if (!el) return; load(el, s, mode) }
    el.lastUse = Date.now()
    if (pin) st.pinned = el
  }

  // Make `s` the playing song, reusing a player that already has it loaded.
  const activate = (s) => {
    let el = holder(s)
    if (el && (el.error || !el.getAttribute('src'))) load(el, s, 'auto') // a stale or failed preload: fetch again
    if (!el) { el = pickIdle() ?? pool.find((_, k) => k !== st.i) ?? pool[st.i]; load(el, s, 'auto') }
    if (st.pinned === el) st.pinned = null
    const old = pool[st.i]
    if (old !== el) old.pause()
    st.i = pool.indexOf(el)
    el.preload = 'auto'
    try { el.currentTime = 0 } catch {}
    el.loop = live.current.repeat === 'one'; el.volume = volumeRef.current; el.lastUse = Date.now()
    setDuration(el.duration && isFinite(el.duration) ? el.duration : 0); setTime(0)
  }

  const hoverTimer = useRef(null)
  const hoverPrefetch = (s) => {
    clearTimeout(hoverTimer.current)
    if (!s?.src || navigator.connection?.saveData) return
    hoverTimer.current = setTimeout(() => prefetch(s, 'metadata'), 250)
  }
  const cancelPrefetch = () => clearTimeout(hoverTimer.current)

  const start = (q, i) => {
    live.current = { ...live.current, queue: q, index: i }
    setQueue(q); setIndex(i)
    const s = q[i]
    if (!s) return
    if (!s.src) {
      audio.pause()
      setNotice('Preview songs have no audio. Use “Add songs” to play your own files.')
      return
    }
    setNotice('')
    activate(s)
    audio.play().catch((e) => setNotice(e?.name === 'NotAllowedError' ? 'Your phone blocked automatic playback. Tap Play to continue.' : 'Could not start playback. Press play again.'))
    setRecent((r) => [s, ...r.filter((x) => x.id !== s.id)].slice(0, 30))
    if (s.remote) api.post(`/recent/${s.id}`).catch(() => {})
  }

  const toggle = () => {
    const cur = live.current.queue[live.current.index]
    if (!cur || !cur.src) return play(cur || songs[0])
    if (audio.paused) audio.play().catch(() => setNotice('Could not resume playback.'))
    else audio.pause()
  }

  const play = (s, list = songs) => {
    if (!s) return
    const cur = live.current.queue[live.current.index]
    if (cur && cur.id === s.id && cur.src) return toggle()
    base.current = list
    const q = shuffle ? [s, ...shuffled(list.filter((x) => x.id !== s.id))] : list
    start(q, q.findIndex((x) => x.id === s.id))
  }

  const next = (auto = false) => {
    const { queue: q, index: i, repeat: r } = live.current
    if (!q.length) return
    if (i + 1 < q.length) return start(q, i + 1)
    if (r === 'all' || !auto) return start(q, 0) // Next button wraps to the first song
    audio.pause() // a song finishing on its own stops at the end of the queue
    audio.currentTime = 0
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
    const q = on ? [cur, ...shuffled(live.current.queue.filter((x) => x.id !== cur.id))] : base.current
    const i = Math.max(0, q.findIndex((x) => x.id === cur.id))
    live.current = { ...live.current, queue: q, index: i }
    setQueue(q); setIndex(i)
  }

  const cycleRepeat = () => setRepeat((r) => (r === 'off' ? 'all' : r === 'all' ? 'one' : 'off'))
  const jump = (i) => start(live.current.queue, i)
  const removeAt = (i) => {
    const { queue: q, index: cur } = live.current
    if (i === cur) return
    const nq = q.filter((_, k) => k !== i)
    const ni = i < cur ? cur - 1 : cur
    live.current = { ...live.current, queue: nq, index: ni }
    setQueue(nq); setIndex(ni)
  }
  const clearUpcoming = () => {
    const { queue: q, index: cur } = live.current
    const nq = q.slice(0, cur + 1)
    live.current = { ...live.current, queue: nq }
    setQueue(nq)
  }
  const toggleFav = (id) => {
    if (!id) return
    const has = favs.has(id)
    setFavs((f) => { const n = new Set(f); has ? n.delete(id) : n.add(id); return n })
    if (!songs.find((s) => s.id === id)?.remote) return
    const call = has ? api.del(`/favourites/${id}`) : api.put(`/favourites/${id}`)
    call.catch((e) => {
      setFavs((f) => { const n = new Set(f); has ? n.add(id) : n.delete(id); return n })
      setNotice(`Could not update favourites: ${e.message}`)
    })
  }

  // Upload audio files to the TuneSpace server (saved permanently in the backend's data folder).
  const addFiles = async (files) => {
    if (!online) return setNotice('The server is not reachable, so songs cannot be saved. Start the backend and refresh the page.')
    const added = []
    const failed = []
    setUploading({ done: 0, total: files.length })
    for (const [n, f] of files.entries()) {
      try {
        if (!/\.(mp3|wav|flac|m4a|ogg|opus|aac)$/i.test(f.name)) throw new Error('not a supported audio type')
        if (f.size > MAX_MB * 1024 * 1024) throw new Error(`larger than ${MAX_MB} MB`)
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
        failed.push(`${f.name} (${e.message})`)
      }
      setUploading({ done: n + 1, total: files.length })
    }
    setUploading(null)
    if (added.length) setSongs((prev) => [...prev.filter((s) => s.remote), ...added])
    let msg = failed.length ? `Could not upload: ${failed.join('; ')}` : ''
    const localOnly = added.filter((s) => s.storage === 'local').length
    if (localOnly) {
      const st = await api.get('/storage').catch(() => null)
      if (st?.cloud_enabled) msg += ` ${localOnly} song(s) were saved on the server computer only because cloud storage is full or unreachable.`
    }
    setNotice(msg.trim())
  }

  const deleteSong = async (id) => {
    try {
      try {
        await api.del(`/songs/${id}`)
      } catch (e) {
        // 502 = the cloud file could not be deleted. The song is still in TuneSpace; the user may force-remove it.
        if (e.status !== 502 || !window.confirm(`${e.message}\n\nRemove the song from TuneSpace anyway? Its file will stay in Backblaze until you delete it there.`)) throw e
        await api.del(`/songs/${id}?force=true`)
      }
    } catch (e) { return setNotice(`Could not delete: ${e.message}`) }
    pool.forEach((el) => { if (el.songId === id && el !== pool[st.i]) { el.removeAttribute('src'); el.songId = null } })
    const cur = live.current.queue[live.current.index]
    if (cur?.id === id) {
      audio.pause(); audio.removeAttribute('src'); pool[st.i].songId = null
      live.current = { ...live.current, queue: [], index: 0 }
      setQueue([]); setIndex(0)
    } else {
      const i = live.current.queue.findIndex((s) => s.id === id)
      if (i >= 0) removeAt(i)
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
    setSongs(list)
    live.current = { ...live.current, queue: live.current.queue.map(upd) }
    setQueue((q) => q.map(upd)); setRecent((r) => r.map(upd))
    base.current = base.current.map(upd)
  }
  const saveSong = async (id, fields, coverBlob, wholeAlbum) => {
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
  const createPlaylist = async (name, songId) => {
    try {
      let p = await api.send('/playlists', { name })
      if (songId) p = await api.put(`/playlists/${p.id}/songs/${songId}`)
      setPlaylists((l) => [...l, p])
      return p
    } catch (e) { setNotice(`Could not create the playlist: ${e.message}`) }
  }
  const renamePlaylist = (id, name) => api.patch(`/playlists/${id}`, { name }).then(swap).catch((e) => setNotice(`Could not rename: ${e.message}`))
  const deletePlaylist = (id) => api.del(`/playlists/${id}`).then(() => setPlaylists((l) => l.filter((x) => x.id !== id))).catch((e) => setNotice(`Could not delete: ${e.message}`))
  const addToPlaylist = (id, songId) => api.put(`/playlists/${id}/songs/${songId}`).then(swap).catch((e) => setNotice(`Could not add the song: ${e.message}`))
  const removeFromPlaylist = (id, songId) => api.del(`/playlists/${id}/songs/${songId}`).then(swap).catch((e) => setNotice(`Could not remove the song: ${e.message}`))

  // Stop the music if the app closes (for example after logging out).
  useEffect(() => () => pool.forEach((el) => { el.pause(); el.removeAttribute('src') }), [])

  // Load the saved library when the app opens.
  useEffect(() => {
    api.get('/songs')
      .then(async (list) => {
        const [favList, recList, pls] = await Promise.all([api.get('/favourites'), api.get('/recent'), api.get('/playlists')])
        setSongs(list.map(fromApi)); setFavs(new Set(favList.map((s) => s.id))); setRecent(recList.map(fromApi)); setPlaylists(pls)
        setOnline(true)
        // Open the connection to the song storage early, so the first song starts sooner.
        api.get('/storage').then((i) => {
          if (!i.cloud_host || document.querySelector('link[data-songs-host]')) return
          const l = document.createElement('link')
          l.rel = 'preconnect'; l.href = `https://${i.cloud_host}`; l.dataset.songsHost = '1'
          document.head.appendChild(l)
        }).catch(() => {})
      })
      .catch(() => setNotice('Cannot reach the TuneSpace server. Start the backend (uvicorn) and refresh. Showing preview songs.'))
  }, [])

  useEffect(() => {
    const cleanups = pool.map((el) => {
      const act = () => pool[st.i] === el // only the player that is playing now may change the screen
      const on = {
        timeupdate: () => act() && setTime(el.currentTime),
        loadedmetadata: () => { if (act()) { setDuration(el.duration || 0); syncPosition(el) } },
        play: () => { if (act()) { setPlaying(true); syncPosition(el) } },
        pause: () => { if (act()) { setPlaying(false); syncPosition(el) } },
        seeked: () => act() && syncPosition(el),
        ended: () => act() && next(true),
        waiting: () => act() && setBuffering(true),
        playing: () => act() && setBuffering(false),
        canplay: () => act() && setBuffering(false),
        error: () => act() && el.getAttribute('src') && setNotice('This file could not be played. Check the format and try again.'),
      }
      Object.entries(on).forEach(([e, f]) => el.addEventListener(e, f))
      return () => Object.entries(on).forEach(([e, f]) => el.removeEventListener(e, f))
    })
    return () => cleanups.forEach((c) => c())
  }, [])
  useEffect(() => { pool.forEach((el) => { el.volume = volume }) }, [volume])

  // Warm up the NEXT song so Next and "song finished" are instant. It waits until the current song is downloaded
  // (or half played), so it never competes with the current song for a weak phone connection.
  useEffect(() => {
    const conn = navigator.connection
    if (SINGLE || conn?.saveData || ['slow-2g', '2g'].includes(conn?.effectiveType)) return
    const id = setInterval(() => {
      const el = pool[st.i]
      const { queue: q, index: i, repeat: r } = live.current
      const nxt = i + 1 < q.length ? q[i + 1] : r === 'all' ? q[0] : null
      if (!nxt?.src || nxt.id === q[i]?.id) return clearInterval(id)
      const len = el.duration
      const got = el.buffered.length ? el.buffered.end(el.buffered.length - 1) : 0
      if (!len || !isFinite(len) || !(got >= len - 2 || el.currentTime >= len * 0.5)) return
      if (st.pinned && st.pinned.songId !== nxt.id) st.pinned = null
      prefetch(nxt, 'auto', true)
      clearInterval(id)
    }, 1000)
    return () => clearInterval(id)
  }, [queue, index, repeat])

  // If a song freezes for about 10 seconds (weak signal), reconnect and carry on from the same spot.
  useEffect(() => {
    let lastTime = -1, frozen = 0
    const id = setInterval(() => {
      const el = pool[st.i]
      if (!el.getAttribute('src') || el.paused || el.ended) { frozen = 0; lastTime = el.currentTime; return }
      frozen = el.currentTime === lastTime && el.readyState < 3 ? frozen + 1 : 0
      lastTime = el.currentTime
      if (frozen === 2) {
        const t = el.currentTime
        try { el.load(); el.currentTime = t; el.play().catch(() => {}) } catch {}
      } else if (frozen === 5) {
        setNotice('The connection is weak, so the song keeps pausing. It will carry on when the signal improves.')
      }
    }, 5000)
    return () => clearInterval(id)
  }, [])
  useEffect(() => { if ('mediaSession' in navigator) navigator.mediaSession.playbackState = playing ? 'playing' : 'paused' }, [playing])
  useEffect(() => { document.title = playing && current?.id ? `${current.title} · ${current.artist}` : 'TuneSpace' }, [playing, current?.id])
  useEffect(() => { pool.forEach((el) => { el.loop = repeat === 'one' }) }, [repeat])

  // Lock-screen / notification controls and background playback where the browser supports it.
  useEffect(() => {
    if (!('mediaSession' in navigator) || !current) return
    navigator.mediaSession.metadata = new MediaMetadata({
      title: current.title, artist: current.artist, album: current.album,
      artwork: current.cover ? [{ src: mediaUrl(current.cover), sizes: '600x600' }] : [],
    })
    const h = {
      play: () => (audio.getAttribute('src') ? audio.play().catch(() => {}) : toggle()),
      pause: () => audio.pause(),
      stop: () => { audio.pause(); audio.currentTime = 0 },
      previoustrack: prev,
      nexttrack: () => next(false),
      seekto: (d) => seek(d.seekTime),
      seekbackward: (d) => seek(Math.max(0, audio.currentTime - (d.seekOffset || 10))),
      seekforward: (d) => seek(Math.min(audio.duration || 0, audio.currentTime + (d.seekOffset || 10))),
    }
    Object.entries(h).forEach(([k, f]) => { try { navigator.mediaSession.setActionHandler(k, f) } catch {} })
  }, [current?.id, current?.cover])

  const value = {
    songs, current, playing, favs, recent, queue, index, shuffle, repeat, volume, time, duration, notice, queueOpen, uploading, online, buffering, deleteSong, refreshSongs, nowOpen, setNowOpen, prefetch: hoverPrefetch, cancelPrefetch, editing, setEditing, saveSong, removeCover, playlists, createPlaylist, renamePlaylist, deletePlaylist, addToPlaylist, removeFromPlaylist,
    play, toggle, next: () => next(false), prev, seek, toggleShuffle, cycleRepeat, setVolume, jump, removeAt, clearUpcoming,
    toggleFav, addFiles, setNotice, setQueueOpen,
  }
  return <PlayerCtx.Provider value={value}>{children}</PlayerCtx.Provider>
}
