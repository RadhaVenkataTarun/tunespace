// Rules for songs kept on the phone. Run with `npm test`.
import { it, expect, beforeEach, afterEach, vi } from 'vitest'
import { installFakeCaches, removeFakeCaches } from './fakeCaches'
import { putCached, getCached, isCached, cacheUsage, removeOld, tidyCache, clearCache, saveCacheSettings, removeCached, resetMemory, setPinned, isPinned, putCover, coverFromPhone } from './songCache'

const MB = 1048576
const song = (id) => ({ id, title: `Song ${id}` })
const file = (mb) => new Blob([new Uint8Array(Math.round(mb * MB))], { type: 'audio/mpeg' })
let phone
beforeEach(() => { localStorage.clear(); resetMemory(); phone = installFakeCaches(); vi.useRealTimers() })
afterEach(() => { removeFakeCaches(); vi.useRealTimers() })

it('keeps a song and gives it back', async () => {
  expect(await putCached(song(1), file(5))).toBe(true)
  expect(isCached(1)).toBe(true)
  expect((await getCached(1)).size).toBe(5 * MB)
  expect(cacheUsage()).toMatchObject({ count: 1, bytes: 5 * MB })
})

it('when the space is full, the song not played for the longest time makes room', async () => {
  saveCacheSettings({ mb: 250 })
  vi.useFakeTimers({ now: 1_000_000_000_000 })
  for (const id of [1, 2, 3]) { await putCached(song(id), file(100)); vi.advanceTimersByTime(60_000) }
  expect(cacheUsage().count).toBe(2) // 300 MB does not fit in 250 MB
  expect(isCached(1)).toBe(false)
  await getCached(2) // played again: now the most recent
  vi.advanceTimersByTime(60_000)
  await putCached(song(4), file(100))
  expect(isCached(3)).toBe(false); expect(isCached(2)).toBe(true); expect(isCached(4)).toBe(true)
  expect(phone.files().length).toBe(2) // the files themselves are gone too, not just the list
})

it('songs not played for the chosen days are removed', async () => {
  saveCacheSettings({ days: 7 })
  vi.useFakeTimers({ now: 1_000_000_000_000 })
  await putCached(song(1), file(1))
  vi.advanceTimersByTime(6 * 86_400_000)
  await putCached(song(2), file(1))
  vi.advanceTimersByTime(2 * 86_400_000) // song 1: 8 days, song 2: 2 days
  expect(await removeOld()).toBe(1)
  expect(isCached(1)).toBe(false); expect(isCached(2)).toBe(true)
})

it('a file bigger than the whole space is not kept; turned off keeps nothing', async () => {
  saveCacheSettings({ mb: 250 })
  expect(await putCached(song(1), file(300))).toBe(false)
  saveCacheSettings({ on: false, mb: 500 })
  expect(await putCached(song(2), file(1))).toBe(false)
  expect(isCached(2)).toBe(false)
})

it('songs deleted from the library and files the phone lost are tidied up', async () => {
  await putCached(song(1), file(1)); await putCached(song(2), file(1)); await putCached(song(3), file(1))
  await (await caches.open('tunespace-songs-v1')).delete(`${location.origin}/__tunespace_song__/3`) // the phone cleared it
  await tidyCache([{ id: 1 }]) // song 2 was deleted from the library
  expect([isCached(1), isCached(2), isCached(3)]).toEqual([true, false, false])
  expect(phone.files().length).toBe(1)
})

it('remove one song, or clear everything', async () => {
  await putCached(song(1), file(1)); await putCached(song(2), file(1))
  await removeCached(1)
  expect(isCached(1)).toBe(false); expect(isCached(2)).toBe(true)
  await clearCache()
  expect(cacheUsage()).toMatchObject({ count: 0, bytes: 0, pinnedCount: 0 })
})

it('downloaded songs are never removed automatically, and do not use the space for kept songs', async () => {
  saveCacheSettings({ mb: 250, days: 7 })
  vi.useFakeTimers({ now: 1_000_000_000_000 })
  await putCached(song(1), file(200), { pin: true }) // a download
  await putCached(song(2), file(200))               // kept by listening
  vi.advanceTimersByTime(60 * 86_400_000)          // two months without playing
  await removeOld()
  expect(isCached(1)).toBe(true); expect(isPinned(1)).toBe(true)
  expect(isCached(2)).toBe(false)
  expect(await putCached(song(3), file(240))).toBe(true) // the download does not count towards the 250 MB
  expect(cacheUsage()).toMatchObject({ count: 1, pinnedCount: 1, pinnedBytes: 200 * MB })
})

it('a download can come from a kept song; downloads stay playable even with keeping switched off', async () => {
  await putCached(song(1), file(1))
  expect(setPinned(1, true)).toBe(true)
  saveCacheSettings({ on: false })
  expect(isCached(1)).toBe(true)
  setPinned(1, false)
  expect(isCached(1)).toBe(false) // a normal kept song again, and keeping is off
})

it('"clear kept songs" leaves downloads alone', async () => {
  await putCached(song(1), file(1), { pin: true }); await putCached(song(2), file(1))
  await clearCache({ downloads: false })
  expect(isCached(1)).toBe(true); expect(isCached(2)).toBe(false)
})

it('cover pictures are kept and found again, whatever login token is in the address', async () => {
  globalThis.URL.createObjectURL ??= () => 'blob:cover'
  await putCover('http://api/api/songs/1/cover?mt=OLD', new Blob(['jpg'], { type: 'image/jpeg' }))
  expect(await coverFromPhone('http://api/api/songs/1/cover?mt=NEW')).toMatch(/^blob:/)
  expect(await coverFromPhone('http://api/api/songs/2/cover')).toBeNull()
})
