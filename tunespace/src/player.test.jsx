// Player tests: run with `npm test`. The real player code runs in a simulated browser with fake songs.
// Playback is faked: play() works at once, and a test "finishes" a song by firing its "ended" event.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, act, cleanup } from '@testing-library/react'

const songs = ['A', 'B', 'C', 'D', 'E', 'F'].map((t, i) => ({
  id: i + 1, title: t, artist: 'x', album: 'al', genre: '', duration: 100, audio_url: `/api/songs/${i + 1}/audio`,
  cover_url: null, storage: 'b2', plays: 0,
}))
const server = vi.hoisted(() => ({ dup: null, playlists: [], calls: [] }))
vi.mock('./api', () => ({
  API_ORIGIN: 'http://api', mediaUrl: (u) => u + '?mt=1', getAuth: () => ({ token: 't' }), saveAuth: () => {},
  api: {
    get: async (p) => { server.calls.push(['get', p]); return p === '/songs' ? songs : p === '/playlists' ? server.playlists : p.startsWith('/songs/duplicate-check') ? { duplicate: server.dup } : p === '/storage' ? null : [] },
    post: async (p) => { server.calls.push(['post', p]); return {} },
    put: async (p) => { server.calls.push(['put', p]); return {} },
    putJson: async (p, body) => { server.calls.push(['putJson', p, body]); return { ...server.playlists[0], song_ids: body.song_ids } },
    del: async () => ({}), patch: async () => ({}), send: async () => ({}),
    upload: async (p) => { server.calls.push(['upload', p]); return {} },
  },
}))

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
const { webcrypto } = await import('node:crypto')
if (!globalThis.crypto?.subtle) Object.defineProperty(globalThis, 'crypto', { value: webcrypto, configurable: true })
if (!File.prototype.arrayBuffer) File.prototype.arrayBuffer = function () { return new Promise((res) => { const r = new FileReader(); r.onload = () => res(r.result); r.readAsArrayBuffer(this) }) }

const { PlayerProvider, usePlayer, CROSSFADE_KEY, PLAYMODE_KEY, KEEPALIVE_KEY, readLog } = await import('./player')
const { installFakeCaches, removeFakeCaches } = await import('./fakeCaches')
const { isCached, cacheUsage } = await import('./songCache')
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
  localStorage.clear(); audios = []; hidden = false; failing = () => false
  ua = 'Mozilla/5.0 (Linux; Android 10; K) Chrome/157 Mobile'
  server.dup = null; server.calls = []; server.playlists = []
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
    await wait(50) // B is downloaded ahead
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
