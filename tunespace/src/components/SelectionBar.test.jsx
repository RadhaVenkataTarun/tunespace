// Selecting several songs and acting on them at once. Run with `npm test`.
import { it, expect, vi, afterEach, beforeEach } from 'vitest'
import { render, cleanup, fireEvent, screen, act } from '@testing-library/react'
// Real browsers have pointer events (with the finger's position); the test browser needs them added.
if (!window.PointerEvent) window.PointerEvent = class extends MouseEvent {}
vi.mock('../api', () => ({ api: { patch: vi.fn(async () => ({})) }, mediaUrl: (u) => u }))
const { api } = await import('../api')
const { SelectionProvider } = await import('../selection')
const { default: SongList } = await import('./SongList')
const { default: SelectionBar } = await import('./SelectionBar')

const songs = [1, 2, 3].map((id) => ({ id, title: `Song ${id}`, artist: 'x', album: 'al', dur: 100, hue: id, cover: null, remote: true }))
const makeCtx = () => ({
  songs, current: { id: 0 }, playing: false, play: vi.fn(), favs: new Set(), toggleFav: vi.fn(), online: true, kept: new Set(), pinned: new Set(),
  playlists: [{ id: 7, name: 'Melody', song_ids: [2] }], addToPlaylist: vi.fn(async () => {}), createPlaylist: vi.fn(),
  playNext: vi.fn(), addToQueue: vi.fn(), download: vi.fn(), deleteSong: vi.fn(async () => {}), refreshSongs: vi.fn(async () => {}), say: vi.fn(),
  setEditing: vi.fn(),
})
const setup = (ctx) => render(<SelectionProvider><SongList list={songs} ctx={ctx} /><SelectionBar ctx={ctx} /></SelectionProvider>)
const row = (n) => screen.getByText(`Song ${n}`).closest('li')
beforeEach(() => vi.useFakeTimers())
afterEach(() => { cleanup(); vi.useRealTimers(); api.patch.mockClear() })

it('long-press selects a song without playing it; then taps tick more songs', () => {
  const ctx = makeCtx(); setup(ctx)
  fireEvent.pointerDown(row(1), { button: 0, clientX: 5, clientY: 5 })
  act(() => { vi.advanceTimersByTime(600) })
  fireEvent.pointerUp(row(1)); fireEvent.click(row(1))
  expect(screen.getByText('1 selected')).toBeTruthy()
  expect(ctx.play).not.toHaveBeenCalled()
  fireEvent.click(row(3))
  expect(screen.getByText('2 selected')).toBeTruthy()
  fireEvent.click(row(3)) // tap again: unticked
  expect(screen.getByText('1 selected')).toBeTruthy()
})

it('a short tap still plays, and a scroll does not start selecting', () => {
  const ctx = makeCtx(); setup(ctx)
  fireEvent.pointerDown(row(2), { button: 0, clientX: 5, clientY: 5 })
  fireEvent.pointerMove(row(2), { clientX: 5, clientY: 60 }) // scrolling
  act(() => { vi.advanceTimersByTime(600) })
  expect(screen.queryByText(/selected/)).toBeNull()
  fireEvent.click(screen.getByLabelText('Play Song 2'))
  expect(ctx.play).toHaveBeenCalled()
})

it('Select all, then Play next and Add to queue act on every chosen song', () => {
  const ctx = makeCtx(); setup(ctx)
  fireEvent.click(screen.getByText('Select'))
  fireEvent.click(screen.getByText('Select all 3'))
  expect(screen.getByText('3 selected')).toBeTruthy()
  fireEvent.click(screen.getByText('Queue'))
  expect(ctx.addToQueue.mock.calls[0][0].map((s) => s.id)).toEqual([1, 2, 3])
  expect(screen.queryByText(/selected/)).toBeNull() // done: selection ends
})

it('Add to playlist skips songs already in it', async () => {
  vi.useRealTimers()
  const ctx = makeCtx(); setup(ctx)
  fireEvent.click(screen.getByText('Select')); fireEvent.click(screen.getByText('Select all 3'))
  fireEvent.click(screen.getByText('Playlist'))
  await act(async () => { fireEvent.click(screen.getByText('Melody')) })
  expect(ctx.addToPlaylist.mock.calls).toEqual([[7, 1], [7, 3]])
  expect(ctx.say).toHaveBeenCalledWith('Added 2 songs to “Melody”')
})

it('Edit changes only the filled-in details, for every chosen song', async () => {
  vi.useRealTimers()
  const ctx = makeCtx(); setup(ctx)
  fireEvent.click(screen.getByText('Select')); fireEvent.click(row(1)); fireEvent.click(row(2))
  fireEvent.click(screen.getByText('Edit'))
  fireEvent.change(screen.getByPlaceholderText('Movie / album'), { target: { value: 'Premam' } })
  await act(async () => { fireEvent.click(screen.getByText('Save')) })
  expect(api.patch.mock.calls).toEqual([['/songs/1', { album: 'Premam' }], ['/songs/2', { album: 'Premam' }]])
  expect(ctx.refreshSongs).toHaveBeenCalled()
})

it('Delete asks first, then deletes each chosen song', async () => {
  vi.useRealTimers()
  const ctx = makeCtx(); setup(ctx)
  fireEvent.click(screen.getByText('Select')); fireEvent.click(row(3))
  window.confirm = vi.fn(() => false)
  await act(async () => { fireEvent.click(screen.getByText('Delete')) })
  expect(ctx.deleteSong).not.toHaveBeenCalled()
  window.confirm = vi.fn(() => true)
  await act(async () => { fireEvent.click(screen.getByText('Delete')) })
  expect(ctx.deleteSong).toHaveBeenCalledWith(3)
})
