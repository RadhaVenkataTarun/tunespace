// Player tests: run with `npm test`. The real player code runs in a simulated browser with fake songs.
// Playback is faked: play() works at once, and a test "finishes" a song by firing its "ended" event.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, act, cleanup } from '@testing-library/react'

const songs = ['A', 'B', 'C', 'D', 'E', 'F'].map((t, i) => ({
  id: i + 1, title: t, artist: 'x', album: 'al', genre: '', duration: 100, audio_url: `/api/songs/${i + 1}/audio`,
  cover_url: null, storage: 'b2', plays: 0,
}))
const server = vi.hoisted(() => ({ dup: null, playlists: [], calls: [], offline: false, asleep: null, similar: null }))
vi.mock('./api', () => {
  const down = () => { if (server.offline) throw new Error('server not reachable') }
  const api = {
    get: async (p) => { server.calls.push(['get', p]); return p === '/songs' ? songs : p === '/playlists' ? server.playlists : p.startsWith('/songs/duplicate-check') ? { duplicate: server.dup } : p === '/storage' ? null : [] },
    post: async (p) => { server.calls.push(['post', p]); return p === '/auth/media-token' ? { media_token: 'm2' } : p.startsWith('/songs/upload/confirm/') ? { id: 77, title: 'Kesariya', artist: 'Arijit', audio_url: '/api/songs/77/audio' } : {} },
    put: async (p) => {
      server.calls.push(['put', p])
      const m = p.match(/^\/playlists\/(\d+)\/songs\/(\d+)$/)
      if (m) { const pl = server.playlists.find((x) => x.id === +m[1]); if (pl && !pl.song_ids.includes(+m[2])) pl.song_ids.push(+m[2]); return pl }
      return {}
    },
    putJson: async (p, body) => { server.calls.push(['putJson', p, body]); return { ...server.playlists[0], song_ids: body.song_ids } },
    del: async (p) => { server.calls.push(['del', p]); return {} }, patch: async () => ({}), send: async () => ({}),
    upload: async (p) => {
      server.calls.push(['upload', p])
      if (server.similar) throw Object.assign(new Error('looks the same'), { status: 409, detail: server.similar })
      return {}
    },
  }
  for (const k of Object.keys(api)) { const f = api[k]; api[k] = async (...a) => { if (server.asleep) await server.asleep; down(); return f(...a) } }
  return { API_ORIGIN: 'http://api', mediaUrl: (u) => u + '?mt=1', getAuth: () => ({ token: 't' }), saveAuth: () => {}, api }
})

// ---- simulated browser ----
let audios = []
let hidden = false
let ua = 'Mozilla/5.0 (Linux; Android 10; K) Chrome/157 Mobile'
let failing = () => false // which song addresses fail to load
const P = HTMLMediaElement.prototype
const prop = (n, d) => Object.defineProperty(P, n, { configurable: true, get() { return this['_' + n] ?? d }, set(v) { this['_' + n] = v } })
;[['paused', true], ['ended', false], ['currentTime', 0], ['duration', 100], ['readyState', 4], ['volume', 1], ['loop', false], ['preload', ''], ['error', null]].forEach(([n, d]) => prop(n, d))
Object.defineProperty(P, 'src', { configurable: true, get() { return this.getAttribute('src') || '' }, set(v) { this.setAttribute('src', v); this._ended = false; this._error = null; this._currentTime = 0 } })
P.play = function () {
  if (failing(this.getAttribute('src') || '')) {
    this._readyState = 0
    setTimeout(() => { this._error = { code: 4 }; this.dispatchEvent(new Event('error')) }, 5)
    return Promise.reject(Object.assign(new Error('x'), { name: 'NotSupportedError' }))
  }
  this._readyState = 4; this._paused = false
  this.dispatchEvent(new Event('play')); this.dispatchEvent(new Event('playing'))
  return Promise.resolve()
}
P.pause = function () { if (!this._paused) { this._paused = true; this.dispatchEvent(new Event('pause')) } }
P.load = function () {}
globalThis.Audio = function () { const el = document.createElement('audio'); audios.push(el); return el }
let blobN = 0
globalThis.URL.createObjectURL = () => `blob:x-${++blobN}`
globalThis.URL.revokeObjectURL = () => {}
globalThis.fetch = vi.fn(() => new Promise(() => {}))
Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => (hidden ? 'hidden' : 'visible') })
Object.defineProperty(navigator, 'userAgent', { configurable: true, get: () => ua })
const devices = new EventTarget() // headphones / Bluetooth changes
Object.defineProperty(navigator, 'mediaDevices', { configurable: true, get: () => devices })
const { webcrypto } = await import('node:crypto')
if (!globalThis.crypto?.subtle) Object.defineProperty(globalThis, 'crypto', { value: webcrypto, configurable: true })
if (!File.prototype.arrayBuffer) File.prototype.arrayBuffer = function () { return new Promise((res) => { const r = new FileReader(); r.onload = () => res(r.result); r.readAsArrayBuffer(this) }) }

const { PlayerProvider, usePlayer, CROSSFADE_KEY, PLAYMODE_KEY, KEEPALIVE_KEY, readLog, AHEAD_DELAY_HIDDEN, GAP_KEY } = await import('./player')
const { installFakeCaches, removeFakeCaches } = await import('./fakeCaches')
const { isCached, cacheUsage, resetMemory } = await import('./songCache')
let ctx
const Grab = () => { ctx = usePlayer(); return null }
const main = () => audios[0]
const tail = () => audios[1] // crossfade helper
const keep = () => audios[2] // silent keep-alive
const S = (t) => ctx.songs.find((s) => s.title === t)
const titles = () => ctx.queue.slice(ctx.index).map((s) => s.title + (s.queued ? '*' : '')).join(' ')
const wait = (ms) => act(async () => { await new Promise((r) => setTimeout(r, ms)) })
const finish = () => act(async () => { const a = main(); a._ended = true; a._paused = true; a.dispatchEvent(new Event('pause')); a.dispatchEvent(new Event('ended')) })
const at = (t) => act(async () => { main().currentTime = t; main().dispatchEvent(new Event('timeupdate')) })
const logText = () => readLog().join('\n')

afterEach(() => { cleanup(); vi.useRealTimers(); removeFakeCaches() })
beforeEach(async () => {
  localStorage.clear(); resetMemory(); audios = []; hidden = false; failing = () => false
  ua = 'Mozilla/5.0 (Linux; Android 10; K) Chrome/157 Mobile'
  server.dup = null; server.calls = []; server.playlists = []; server.offline = false; server.asleep = null; server.similar = null
  globalThis.fetch.mockClear()
  render(<PlayerProvider><Grab /></PlayerProvider>)
  await wait(30)
  await act(async () => { ctx.play(S('A'), ctx.songs) })
})

describe('queue', () => {
  it('queued songs play in the order added, before the rest of the list', async () => {
    await act(async () => { ctx.addToQueue(S('E')); ctx.addToQueue(S('C')); ctx.playNext(S('F')) })
    expect(titles()).toBe('A F* E* C* B C D E F')
    const order = [ctx.current.title]
    for (let k = 0; k < 4; k++) { await finish(); order.push(ctx.current.title) }
    expect(order).toEqual(['A', 'F', 'E', 'C', 'B'])
    expect(ctx.queue.map((s) => s.title).join(' ')).toBe('A B C D E F') // queued songs left after playing
  })
  it('reorder, remove and clear your queued songs', async () => {
    await act(async () => { ctx.addToQueue([S('E'), S('C'), S('F')]) })
    await act(async () => { ctx.moveQueued(ctx.index + 3, -1) })
    expect(titles()).toBe('A E* F* C* B C D E F')
    await act(async () => { ctx.removeAt(ctx.index + 1) })
    expect(titles()).toBe('A F* C* B C D E F')
    await act(async () => { ctx.clearQueued() })
    expect(titles()).toBe('A B C D E F')
  })
  it('shuffle and starting another song keep your queued songs next', async () => {
    await act(async () => { ctx.addToQueue([S('E'), S('F')]) })
    await act(async () => { ctx.toggleShuffle() })
    expect(titles().startsWith('A E* F*')).toBe(true)
    await act(async () => { ctx.toggleShuffle() })
    await act(async () => { ctx.play(S('C'), ctx.songs) })
    expect(titles()).toBe('C E* F* D E F')
  })
})

describe('play counts', () => {
  it('a play counts after 30 seconds of real listening, once', async () => {
    for (let t = 1; t <= 29; t++) await at(t)
    expect(S('A').plays).toBe(0)
    await at(30); await at(31); await at(32)
    expect(S('A').plays).toBe(1)
    expect(server.calls.filter(([m, p]) => m === 'post' && p === '/songs/1/played')).toHaveLength(1)
  })
  it('jumping forward does not count as listening', async () => {
    await at(1); await at(50); await at(95)
    expect(S('A').plays).toBe(0)
    await finish()
    expect(server.calls.some(([, p]) => p === '/songs/1/played')).toBe(false)
  })
})

describe('playlist order', () => {
  it('moves show at once and are saved once, shortly after the last move', async () => {
    server.playlists = [{ id: 7, name: 'Trip', song_ids: [1, 2, 3, 4] }]
    cleanup(); audios = []
    render(<PlayerProvider><Grab /></PlayerProvider>); await wait(30)
    await act(async () => { ctx.movePlaylistSong(7, 3, 0) })
    await act(async () => { ctx.movePlaylistSong(7, 2, 3) })
    expect(ctx.playlists[0].song_ids).toEqual([4, 1, 3, 2])
    await wait(1000)
    const saves = server.calls.filter(([m]) => m === 'putJson')
    expect(saves).toEqual([['putJson', '/playlists/7/order', { song_ids: [4, 1, 3, 2] }]])
  })
})

describe('crossfade', () => {
  it('is off by default', async () => {
    await at(98.5)
    expect(tail().getAttribute('src')).toBeNull()
  })
  it('blends into the next song, following the queue, then cleans up', async () => {
    localStorage.setItem(CROSSFADE_KEY, '2')
    await act(async () => { ctx.addToQueue(S('D')) })
    await at(98.1)
    await act(async () => { tail().dispatchEvent(new Event('loadedmetadata')) })
    expect(ctx.current.title).toBe('D')
    expect(main().volume).toBeLessThan(0.15); expect(tail().paused).toBe(false)
    await wait(2300)
    expect(tail().getAttribute('src')).toBeNull(); expect(main().volume).toBeCloseTo(ctx.volume)
  })
  it('pausing during the blend stops both', async () => {
    localStorage.setItem(CROSSFADE_KEY, '4')
    await at(97)
    await act(async () => { tail().dispatchEvent(new Event('loadedmetadata')) })
    await act(async () => { ctx.toggle() })
    expect(main().paused).toBe(true); expect(tail().paused).toBe(true)
  })
})

describe('sleep timer', () => {
  it('is off unless you set it', () => { expect(ctx.sleep).toBeNull() })
  it('stops after the chosen time and turns itself off', async () => {
    await act(async () => { ctx.setSleep(0.03) }) // 1.8 seconds
    await wait(2500)
    expect(main().paused).toBe(true); expect(ctx.sleep).toBeNull()
    expect(JSON.parse(localStorage.getItem('tunespace_player')).playing).toBe(false)
  })
  it('"end of this song" stops with the next song ready', async () => {
    await act(async () => { ctx.setSleep('song') })
    await finish()
    expect(ctx.current.title).toBe('B'); expect(ctx.playing).toBe(false)
  })
})

describe('songs that will not load', () => {
  beforeEach(() => { localStorage.setItem(PLAYMODE_KEY, 'stream') })
  it('a song that fails once is asked for again and plays', async () => {
    let n = 0
    failing = (src) => src.includes('/songs/2/') && n++ === 0
    await finish(); await wait(100)
    expect(ctx.current.title).toBe('B'); expect(ctx.playing).toBe(true)
  })
  it('a song that never loads is skipped and the music carries on', async () => {
    failing = (src) => src.includes('/songs/2/')
    await finish(); await wait(11500)
    expect(ctx.current.title).toBe('C'); expect(ctx.playing).toBe(true)
    expect(logText()).toMatch(/SKIPPED "B"/)
  })
})

describe('screen off (Android)', () => {
  it('the silent keep-alive runs between songs and stops on a real pause', async () => {
    expect(keep().paused).toBe(false); expect(keep().volume).toBe(1)
    let runningAtEnd = null
    main().addEventListener('ended', () => { runningAtEnd = !keep().paused }, { once: true })
    await finish()
    expect(runningAtEnd).toBe(true)
    await act(async () => { ctx.toggle() })
    expect(keep().paused).toBe(true)
  })
  it('keep-alive can be turned off and never runs on iPhone', async () => {
    cleanup(); audios = []; localStorage.setItem(KEEPALIVE_KEY, 'off')
    render(<PlayerProvider><Grab /></PlayerProvider>); await wait(30)
    await act(async () => { ctx.play(S('A'), ctx.songs) })
    expect(keep().paused).toBe(true)
    cleanup(); audios = []; localStorage.removeItem(KEEPALIVE_KEY); ua = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)'
    render(<PlayerProvider><Grab /></PlayerProvider>); await wait(30)
    await act(async () => { ctx.play(S('A'), ctx.songs) })
    expect(keep().getAttribute('src')).toBeNull()
  })
  it('after a call, the music carries on when you come back to the app', async () => {
    await at(40)
    hidden = true
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')) })
    await act(async () => { main().pause() }) // the phone stops the music for a call
    expect(ctx.playing).toBe(false)
    expect(keep().paused).toBe(true)
    hidden = false
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')) })
    await wait(800)
    expect(main().paused).toBe(false); expect(ctx.playing).toBe(true); expect(keep().paused).toBe(false)
    expect(ctx.current.title).toBe('A')
    expect(logText()).toMatch(/carrying on after the interruption/)
  })
  it('never carries on after your own pause, or when headphones were removed', async () => {
    await at(40)
    await act(async () => { ctx.toggle() }) // you paused it
    hidden = true; await act(async () => { document.dispatchEvent(new Event('visibilitychange')) })
    hidden = false; await act(async () => { document.dispatchEvent(new Event('visibilitychange')) })
    await wait(800)
    expect(main().paused).toBe(true)
    await act(async () => { ctx.toggle() })
    await act(async () => { main().pause() }) // the phone stops it...
    await act(async () => { devices.dispatchEvent(new Event('devicechange')) }) // ...because the headphones came out
    hidden = true; await act(async () => { document.dispatchEvent(new Event('visibilitychange')) })
    hidden = false; await act(async () => { document.dispatchEvent(new Event('visibilitychange')) })
    await wait(800)
    expect(main().paused).toBe(true)
    expect(logText()).toMatch(/not carrying on/)
  })
  it('the keep-alive is started again if the phone stops it while music plays', async () => {
    await act(async () => { keep().pause() })
    await wait(1600)
    expect(keep().paused).toBe(false)
    expect(logText()).toMatch(/keep-alive was stopped by the phone/)
  })
  it('the phone pausing a brand-new song is undone once; your own pause never', async () => {
    hidden = true
    await finish()
    await act(async () => { main().pause() }) // nobody in the app asked for this
    expect(main().paused).toBe(false)
    expect(logText()).toMatch(/carried on after the phone paused the new song/)
    await act(async () => { ctx.toggle() })
    expect(main().paused).toBe(true)
  })
  it('stream mode streams every song and downloads nothing ahead', async () => {
    cleanup(); audios = []; localStorage.setItem(PLAYMODE_KEY, 'stream'); hidden = true
    render(<PlayerProvider><Grab /></PlayerProvider>); await wait(30)
    await act(async () => { ctx.play(S('A'), ctx.songs) }); await finish()
    expect(main().getAttribute('src')).toBe('http://api/api/songs/2/audio?mt=1')
    expect(globalThis.fetch).not.toHaveBeenCalled()
  })
})

describe('uploads', () => {
  const similar = { code: 'similar', token: 'tok1', new: { title: 'Kesariya' }, match: { id: 1, title: 'Kesariya', artist: 'Arijit Singh', duration: 268 } }
  const file = () => new File([new Uint8Array([9, 9, 9])], 'Kesariya - SenSongs.mp3', { type: 'audio/mpeg' })
  // like a real browser: measuring the picked file's length reports it
  const realAudio = globalThis.Audio
  beforeEach(() => {
    globalThis.Audio = function () { const el = { preload: '', duration: 268 }; Object.defineProperty(el, 'src', { set() { setTimeout(() => el.onloadedmetadata?.(), 0) } }); return el }
  })
  afterEach(() => { globalThis.Audio = realAudio })
  it('the same song from another site: you choose "Upload anyway"', async () => {
    server.similar = similar
    window.confirm = vi.fn(() => true)
    await act(async () => { await ctx.addFiles([file()]) })
    expect(window.confirm.mock.calls[0][0]).toMatch(/looks like a song already in your library[\s\S]*Arijit Singh \(4:28\)[\s\S]*Upload it anyway/)
    expect(server.calls).toContainEqual(['post', '/songs/upload/confirm/tok1'])
    expect(ctx.songs.some((s) => s.id === 77)).toBe(true)
  })
  it('the same song from another site: you choose to skip it', async () => {
    server.similar = similar
    window.confirm = vi.fn(() => false)
    await act(async () => { await ctx.addFiles([file()]) })
    expect(server.calls).toContainEqual(['del', '/songs/upload/tok1'])
    expect(ctx.notice).toMatch(/Skipped 1 song[\s\S]*looks like “Kesariya”/)
  })

  it('a song already in the library is skipped without uploading', async () => {
    server.dup = { id: 1, title: 'A', artist: 'x' }
    const f = new File([new Uint8Array([1, 2, 3])], 'A copy.mp3', { type: 'audio/mpeg' })
    await act(async () => { await ctx.addFiles([f]) })
    expect(server.calls.some(([m]) => m === 'upload')).toBe(false)
    expect(ctx.notice).toMatch(/Skipped 1 song already in your library: A copy\.mp3/)
  })
})

describe('songs kept on the phone', () => {
  const songFetches = () => globalThis.fetch.mock.calls.filter((c) => String(c[0]).includes('/audio')).map((c) => String(c[0]))
  const listen30 = async () => { for (let t = 1; t <= 31; t++) await at(t) }
  beforeEach(() => {
    installFakeCaches()
    globalThis.fetch = vi.fn(async (u) => ({ ok: true, blob: async () => new Blob([String(u)], { type: 'audio/mpeg' }) }))
  })

  it('a song downloaded ahead and listened to is kept, with no extra download', async () => {
    hidden = true
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')) })
    await wait(AHEAD_DELAY_HIDDEN + 100) // B is downloaded ahead, a few seconds after leaving the app
    await finish(); await wait(20)
    expect(ctx.current.title).toBe('B')
    const before = songFetches().filter((u) => u.includes('/songs/2/')).length
    await listen30(); await wait(50)
    expect(isCached(2)).toBe(true)
    expect(songFetches().filter((u) => u.includes('/songs/2/')).length).toBe(before) // nothing downloaded again
    expect(logText()).toMatch(/kept on the phone/)
  })

  it('a streamed song is fetched once more to keep it, then plays from the phone without a download', async () => {
    cleanup(); audios = []; localStorage.setItem(PLAYMODE_KEY, 'stream')
    render(<PlayerProvider><Grab /></PlayerProvider>); await wait(30)
    await act(async () => { ctx.play(S('C'), ctx.songs) })
    await listen30(); await wait(50)
    expect(songFetches().filter((u) => u.includes('/songs/3/'))).toHaveLength(1) // the one extra download
    expect(isCached(3)).toBe(true)
    globalThis.fetch.mockClear()
    await act(async () => { ctx.play(S('A'), ctx.songs) })
    await act(async () => { ctx.play(S('C'), ctx.songs) }); await wait(30)
    expect(main().getAttribute('src')).toMatch(/^blob:/) // even in streaming mode
    expect(songFetches().filter((u) => u.includes('/songs/3/'))).toHaveLength(0)
    expect(logText()).toMatch(/playing from the phone "C" \(no download\)/)
  })

  it('turned off: nothing is kept', async () => {
    localStorage.setItem('tunespace_songcache_settings', JSON.stringify({ on: false }))
    await listen30(); await wait(50)
    expect(cacheUsage().count).toBe(0)
  })

  it('deleting a song removes its phone copy', async () => {
    await listen30(); await wait(50)
    expect(isCached(1)).toBe(true)
    await act(async () => { await ctx.deleteSong(1) })
    expect(isCached(1)).toBe(false)
  })
})

describe('offline', () => {
  const songFetches = () => globalThis.fetch.mock.calls.filter((c) => String(c[0]).includes('/audio')).map((c) => String(c[0]))
  beforeEach(() => {
    installFakeCaches()
    globalThis.fetch = vi.fn(async (u) => {
      if (server.offline) throw new TypeError('Failed to fetch')
      return { ok: true, blob: async () => new Blob([String(u)], { type: 'audio/mpeg' }) }
    })
  })
  // Use the app online once (that saves the library on the phone), keep some songs, then open it with no connection.
  const openOffline = async (keepIds) => {
    server.playlists = [{ id: 7, name: 'Trip', song_ids: [1, 2, 3, 4] }]
    cleanup(); audios = []
    render(<PlayerProvider><Grab /></PlayerProvider>); await wait(30)
    await act(async () => { ctx.download(ctx.songs.filter((s) => keepIds.includes(s.id))) }); await wait(100)
    await wait(900) // the library copy is saved shortly after loading
    cleanup(); audios = []; server.offline = true; globalThis.fetch.mockClear()
    render(<PlayerProvider><Grab /></PlayerProvider>); await wait(50)
  }

  it('opens with the library saved on the phone; only songs on the phone can play', async () => {
    await openOffline([2, 4])
    expect(ctx.online).toBe(false)
    expect(ctx.songs.map((s) => s.title)).toEqual(['A', 'B', 'C', 'D', 'E', 'F'])
    expect([...ctx.kept].sort()).toEqual([2, 4])
    expect(ctx.playlists[0].name).toBe('Trip')
    await act(async () => { ctx.play(S('A'), ctx.songs) })
    expect(ctx.playing).toBe(false); expect(ctx.toast).toMatch(/not on this phone/)
    await act(async () => { ctx.play(S('B'), ctx.songs) }); await wait(20)
    expect(ctx.current.title).toBe('B'); expect(main().getAttribute('src')).toMatch(/^blob:/)
    expect(songFetches()).toHaveLength(0) // nothing from the internet
  })

  it('when a song ends, it goes on with the next song that is on the phone', async () => {
    await openOffline([2, 4])
    await act(async () => { ctx.play(S('B'), ctx.songs) }); await wait(20)
    await finish(); await wait(20)
    expect(ctx.current.title).toBe('D') // C is not on the phone: skipped
    await finish(); await wait(20)
    expect(ctx.playing).toBe(false) // E and F are not on the phone either: the music stops after D
  })

  it('after the last song on the phone it waits at the first one, ready to play; Repeat keeps going', async () => {
    await openOffline([2, 4])
    await act(async () => { ctx.play(S('D'), ctx.songs) }); await wait(20) // offline, the list is just B and D
    await finish(); await wait(50)
    expect(ctx.current.title).toBe('B') // back at the first song, never on a song that cannot play
    expect(ctx.playing).toBe(false)
    await act(async () => { ctx.toggle() }); await wait(20)
    expect(ctx.playing).toBe(true); expect(ctx.current.title).toBe('B')
    expect(main().getAttribute('src')).toMatch(/^blob:/)
    await act(async () => { ctx.cycleRepeat() }) // Repeat all
    await finish(); await wait(20)
    expect(ctx.current.title).toBe('D')
    await finish(); await wait(20)
    expect(ctx.current.title).toBe('B'); expect(ctx.playing).toBe(true) // goes round and round
  })

  it('opening offline: the song you were last on is replaced by one on the phone', async () => {
    server.playlists = []
    cleanup(); audios = []
    render(<PlayerProvider><Grab /></PlayerProvider>); await wait(30)
    await act(async () => { ctx.download([S('C'), S('E')]) }); await wait(100)
    await act(async () => { ctx.play(S('F'), ctx.songs) }); await wait(900) // last on F, which is not on the phone
    cleanup(); audios = []; server.offline = true
    render(<PlayerProvider><Grab /></PlayerProvider>); await wait(80)
    expect(['C', 'E']).toContain(ctx.current.title)
    expect(ctx.playing).toBe(false)
    await act(async () => { ctx.toggle() }); await wait(20)
    expect(ctx.playing).toBe(true); expect(main().getAttribute('src')).toMatch(/^blob:/)
  })

  it('online too: when a list ends, it waits at its first song', async () => {
    await act(async () => { ctx.play(S('F'), ctx.songs) }); await wait(20)
    await finish(); await wait(20)
    expect(ctx.current.title).toBe('A'); expect(ctx.playing).toBe(false)
  })

  it('a queue made online skips songs that are not on the phone, and stops when none are left', async () => {
    server.playlists = []
    cleanup(); audios = []
    render(<PlayerProvider><Grab /></PlayerProvider>); await wait(30)
    await act(async () => { ctx.download([S('C')]) }); await wait(100)
    await act(async () => { ctx.play(S('A'), ctx.songs) }); await wait(20)
    server.offline = true
    await act(async () => { ctx.toggleFav(1) }) // the app notices the connection is gone
    await finish(); await wait(20)
    expect(ctx.current.title).toBe('C') // B skipped
    await finish(); await wait(50)
    expect(ctx.playing).toBe(false)
    expect(ctx.current.title).toBe('C') // ready at the song on the phone, not stuck on D, E or F
  })

  it('changes made offline wait, and are sent first when back online', async () => {
    await openOffline([2])
    await act(async () => { ctx.toggleFav(2) })
    await act(async () => { ctx.removeFromPlaylist(7, 3) })
    expect(ctx.favs.has(2)).toBe(true) // shown at once
    expect(ctx.playlists[0].song_ids).toEqual([1, 2, 4])
    expect(ctx.notice).toBe('')
    expect(JSON.parse(localStorage.getItem('tunespace_outbox')).map((x) => x.path)).toEqual(['/favourites/2', '/playlists/7/songs/3'])
    server.offline = false; server.calls = []
    await act(async () => { await ctx.reconnect() })
    expect(ctx.online).toBe(true)
    const order = server.calls.map(([m, p]) => `${m} ${p}`)
    expect(order.indexOf('put /favourites/2')).toBeGreaterThanOrEqual(0)
    expect(order.indexOf('put /favourites/2')).toBeLessThan(order.indexOf('get /songs')) // sent before reloading
    expect(JSON.parse(localStorage.getItem('tunespace_outbox'))).toEqual([])
  })

  it('things that need the server say so offline', async () => {
    await openOffline([2])
    await act(async () => { await ctx.createPlaylist('New') })
    expect(ctx.notice).toMatch(/needs an internet connection/)
    await act(async () => { await ctx.deleteSong(2) })
    expect(isCached(2)).toBe(true) // nothing was removed
  })

  it('downloads stay, and a downloaded playlist downloads songs added to it later', async () => {
    server.playlists = [{ id: 7, name: 'Trip', song_ids: [1, 2] }]
    cleanup(); audios = []
    render(<PlayerProvider><Grab /></PlayerProvider>); await wait(30)
    await act(async () => { ctx.downloadList('playlist:7') }); await wait(100)
    expect([...ctx.pinned].sort()).toEqual([1, 2])
    expect(ctx.isListDownloaded('playlist:7')).toBe(true)
    await act(async () => { ctx.addToPlaylist(7, 5) }); await wait(100)
    expect(ctx.pinned.has(5)).toBe(true)
    await act(async () => { ctx.removeListDownload('playlist:7') })
    expect(ctx.pinned.size).toBe(0)
  })
})

describe('opening while the server wakes up', () => {
  let wake
  beforeEach(() => {
    installFakeCaches()
    globalThis.fetch = vi.fn(async (u) => ({ ok: true, blob: async () => new Blob([String(u)], { type: 'audio/mpeg' }) }))
  })
  // Use the app once (library saved, songs B and D stored, last on B), then open it with the server asleep.
  const openWhileAsleep = async () => {
    server.playlists = [{ id: 7, name: 'Trip', song_ids: [1, 2] }]
    cleanup(); audios = []
    render(<PlayerProvider><Grab /></PlayerProvider>); await wait(30)
    await act(async () => { ctx.download([S('B'), S('D')]) }); await wait(100)
    await act(async () => { ctx.play(S('B'), ctx.songs) }); await wait(20)
    await act(async () => { ctx.toggle() }) // paused on B
    await wait(900) // library and player state saved
    cleanup(); audios = []
    server.asleep = new Promise((r) => { wake = r })
    render(<PlayerProvider><Grab /></PlayerProvider>); await wait(50)
  }

  it('the saved library shows at once, and a stored song plays from the device straight away', async () => {
    await openWhileAsleep()
    expect(ctx.connecting).toBe(true)
    expect(ctx.songs.map((s) => s.title)).toEqual(['A', 'B', 'C', 'D', 'E', 'F'])
    expect(ctx.playlists[0].name).toBe('Trip')
    expect(ctx.current.title).toBe('B')
    expect(main().getAttribute('src')).toMatch(/^blob:/) // from the device, not waiting for the server
    await act(async () => { ctx.toggle() }); await wait(20)
    expect(ctx.playing).toBe(true)
    await act(async () => { ctx.play(S('A'), ctx.songs) }) // not stored: must wait for the server
    expect(ctx.current.title).toBe('B'); expect(ctx.toast).toMatch(/not on this phone/)
  })

  it('when the server wakes up, everything becomes available without interrupting the song', async () => {
    await openWhileAsleep()
    await act(async () => { ctx.toggle() }); await wait(20)
    const src = main().getAttribute('src')
    await act(async () => { ctx.toggleFav(4) }) // made while the server is asleep
    await act(async () => { wake(); server.asleep = null }); await wait(100)
    expect(ctx.connecting).toBe(false); expect(ctx.online).toBe(true)
    expect(ctx.playing).toBe(true); expect(main().getAttribute('src')).toBe(src) // same song, still playing
    expect(server.calls.some(([m, p]) => m === 'put' && p === '/favourites/4')).toBe(true) // the change was sent
    await act(async () => { ctx.play(S('A'), ctx.songs) }); await wait(20)
    expect(ctx.current.title).toBe('A') // other songs play now
  })

  it('with no internet at all it shows Offline instead of "waking up"', async () => {
    await openWhileAsleep()
    server.offline = true
    await act(async () => { wake(); server.asleep = null }); await wait(50)
    expect(ctx.connecting).toBe(false); expect(ctx.online).toBe(false)
  })
})

describe('in the background', () => {
  it('the time display stops updating (no redraws), and catches up when you come back', async () => {
    await at(10)
    expect(ctx.time).toBe(10)
    hidden = true
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')) })
    await at(20); await at(30)
    expect(ctx.time).toBe(10) // no updates while another app is in front
    hidden = false
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')) })
    expect(ctx.time).toBe(30) // back: shows the right time at once
  })

  it('loading ahead waits until the app being opened has started', async () => {
    installFakeCaches()
    globalThis.fetch = vi.fn(async (u) => ({ ok: true, blob: async () => new Blob([String(u)], { type: 'audio/mpeg' }) }))
    hidden = true
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')) })
    await wait(300)
    expect(globalThis.fetch).not.toHaveBeenCalled() // not at the moment of switching apps
    await wait(AHEAD_DELAY_HIDDEN)
    expect(globalThis.fetch.mock.calls.some((c) => String(c[0]).includes('/songs/2/'))).toBe(true)
  })

  it('but straight away when the song is about to end', async () => {
    installFakeCaches()
    globalThis.fetch = vi.fn(async (u) => ({ ok: true, blob: async () => new Blob([String(u)], { type: 'audio/mpeg' }) }))
    main().currentTime = 92 // 8 seconds left
    hidden = true
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')) })
    await wait(100)
    expect(globalThis.fetch.mock.calls.some((c) => String(c[0]).includes('/songs/2/'))).toBe(true)
  })
})

describe('pause between songs', () => {
  it('the next song starts after the chosen pause; the lock-screen keep-alive keeps going meanwhile', async () => {
    localStorage.setItem(GAP_KEY, '0.5')
    await finish()
    await wait(250)
    expect(ctx.current.title).toBe('A') // still in the pause
    expect(keep().paused).toBe(false) // Android keeps the sound for the app during the pause
    await wait(400)
    expect(ctx.current.title).toBe('B'); expect(ctx.playing).toBe(true)
  })

  it('pressing Next during the pause goes on at once, and only one song further', async () => {
    localStorage.setItem(GAP_KEY, '1')
    await finish()
    await act(async () => { ctx.next() })
    expect(ctx.current.title).toBe('B')
    await wait(1200)
    expect(ctx.current.title).toBe('B') // the pause did not move on a second time
  })

  it('with a pause chosen there is no crossfade', async () => {
    localStorage.setItem(GAP_KEY, '0.5'); localStorage.setItem(CROSSFADE_KEY, '4')
    await at(97)
    expect(tail().getAttribute('src')).toBeNull()
  })
})
