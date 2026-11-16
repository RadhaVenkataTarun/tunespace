// Changes made offline wait on the phone and go out in order later. Run with `npm test`.
import { it, expect, beforeEach } from 'vitest'
import { queueChange, sendWaiting, outboxSize, saveLibrary, hasLibrary, loadLibrary } from './offline'

const fakeApi = (behaviour) => {
  const sent = []
  const call = (method) => async (path, body) => {
    const r = behaviour(method, path)
    if (r === 'offline') throw new Error('server not reachable')
    if (r === 'refused') throw Object.assign(new Error('Not found'), { status: 404 })
    sent.push([method, path, body])
    return {}
  }
  return { sent, api: { put: call('PUT'), post: call('POST'), del: call('DELETE'), putJson: call('PUTJSON') } }
}
beforeEach(() => localStorage.clear())

it('sends waiting changes in the order they were made', async () => {
  queueChange('PUT', '/favourites/3'); queueChange('DELETE', '/favourites/3'); queueChange('PUTJSON', '/playlists/1/order', { song_ids: [2, 1] })
  const { sent, api } = fakeApi(() => 'ok')
  expect(await sendWaiting(api)).toBe(3)
  expect(sent).toEqual([['PUT', '/favourites/3', undefined], ['DELETE', '/favourites/3', undefined], ['PUTJSON', '/playlists/1/order', { song_ids: [2, 1] }]])
  expect(outboxSize()).toBe(0)
})

it('still no connection: everything stays for next time', async () => {
  queueChange('POST', '/recent/1'); queueChange('POST', '/recent/2')
  const { api } = fakeApi(() => 'offline')
  expect(await sendWaiting(api)).toBe(0)
  expect(outboxSize()).toBe(2)
})

it('a change the server refuses (song deleted meanwhile) is dropped, the rest still goes', async () => {
  queueChange('PUT', '/favourites/9'); queueChange('PUT', '/favourites/4')
  const { sent, api } = fakeApi((m, p) => (p.endsWith('/9') ? 'refused' : 'ok'))
  expect(await sendWaiting(api)).toBe(1)
  expect(sent.map((x) => x[1])).toEqual(['/favourites/4'])
  expect(outboxSize()).toBe(0)
})

it('the library copy is saved and found again', () => {
  expect(hasLibrary()).toBe(false)
  saveLibrary({ songs: [{ id: 1, title: 'A' }], favs: [1], recent: [], playlists: [] })
  expect(hasLibrary()).toBe(true)
  expect(loadLibrary().favs).toEqual([1])
})

it('sending works again and again (it never gets stuck after a first run)', async () => {
  const { sent, api } = fakeApi(() => 'ok')
  expect(await sendWaiting(api)).toBe(0) // nothing waiting
  queueChange('PUT', '/favourites/1')
  expect(await sendWaiting(api)).toBe(1)
  queueChange('PUT', '/favourites/2')
  expect(await sendWaiting(api)).toBe(1)
  expect(sent.map((x) => x[1])).toEqual(['/favourites/1', '/favourites/2'])
})
