// Artist and album pages, keyboard shortcuts, drag and drop, playlist pictures. Run with `npm test`.
import { useState } from 'react'
import { it, expect, vi, afterEach } from 'vitest'
import { render, cleanup, fireEvent, screen, act } from '@testing-library/react'
import { MemoryRouter, Routes, Route } from 'react-router-dom'
vi.mock('./api', () => ({ API_ORIGIN: 'http://api', mediaUrl: (u) => u, getAuth: () => ({ username: 'tarun' }), saveAuth: () => {}, api: {} }))
const { ArtistPage, AlbumPage } = await import('./pages')
const { useShortcuts, ShortcutsHelp } = await import('./components/Shortcuts')
const { SelectionProvider } = await import('./selection')
const { default: LibraryPanel } = await import('./components/LibraryPanel')
const { DRAG_TYPE } = await import('./components/SongList')
const { albumGroups } = await import('./data')

const song = (id, title, artist, album, cover, plays = 0) => ({ id, title, artist, album, cover, plays, hue: id, dur: 200, remote: true, src: 'x' })
const songs = [
  song(1, 'Kesariya', 'Arijit Singh', 'Brahmastra', 'c1', 9), song(2, 'Deva Deva', 'Arijit Singh, Jonita', 'Brahmastra', 'c1', 2),
  song(3, 'Tum Hi Ho', 'Arijit Singh', 'Aashiqui 2', 'c2', 5), song(4, 'Hangova', 'Anirudh', 'DC', 'c3'),
]
const makeCtx = (over = {}) => ({
  songs, recent: [], favs: new Set(), playlists: [{ id: 7, name: 'Melody', song_ids: [4], cover_url: '/api/playlists/7/cover?v=abc' }],
  current: { id: 0 }, playing: false, online: true, kept: new Set(), pinned: new Set(), queue: [], index: 0, volume: 0.5, time: 30, duration: 200,
  play: vi.fn(), shufflePlay: vi.fn(), addToQueue: vi.fn(), download: vi.fn(), toggleFav: vi.fn(), addToPlaylist: vi.fn(async () => {}), say: vi.fn(),
  toggle: vi.fn(), next: vi.fn(), prev: vi.fn(), seek: vi.fn(), setVolume: vi.fn(), toggleShuffle: vi.fn(), cycleRepeat: vi.fn(), setQueueOpen: vi.fn(), queueOpen: false,
  ...over,
})
afterEach(() => cleanup())
const at = (path, el) => render(<SelectionProvider><MemoryRouter initialEntries={[path]}><Routes>
  <Route path="/artist/:name" element={el} /><Route path="/album/:albumKey" element={el} /></Routes></MemoryRouter></SelectionProvider>)

it('artist page: all their songs (most played first), their albums, Play and Shuffle', () => {
  const ctx = makeCtx()
  at('/artist/Arijit%20Singh', <ArtistPage ctx={ctx} />)
  expect(screen.getByRole('heading', { name: 'Arijit Singh' })).toBeTruthy()
  expect(screen.getByText(/3 songs · 2 albums/)).toBeTruthy() // including the song he sings with Jonita
  const titles = screen.getAllByRole('listitem').map((li) => li.querySelector('p')?.textContent)
  expect(titles).toEqual(['Kesariya', 'Tum Hi Ho', 'Deva Deva'])
  fireEvent.click(screen.getByText('Shuffle'))
  expect(ctx.shufflePlay.mock.calls[0][0].map((s) => s.id)).toEqual([1, 3, 2])
})

it('album page: the songs, each singer linked', () => {
  const ctx = makeCtx()
  const key = albumGroups(songs).find((g) => g.name === 'Brahmastra').key
  at(`/album/${encodeURIComponent(key)}`, <AlbumPage ctx={ctx} />)
  expect(screen.getByRole('heading', { name: 'Brahmastra' })).toBeTruthy()
  expect(screen.getByRole('link', { name: 'Jonita' }).getAttribute('href')).toBe('/artist/Jonita')
  fireEvent.click(screen.getByText('Play'))
  expect(ctx.play.mock.calls[0][0].id).toBe(1)
})

it('unknown artist or album says so', () => {
  at('/artist/Nobody', <ArtistPage ctx={makeCtx()} />)
  expect(screen.getByText('Artist not found')).toBeTruthy()
})

function Keys({ ctx }) {
  const [help, setHelp] = useState(false)
  useShortcuts(ctx, setHelp)
  return <><input aria-label="box" /><ShortcutsHelp open={help} onClose={() => setHelp(false)} /></>
}
const press = (key, opts = {}) => fireEvent.keyDown(document.activeElement || window, { key, ...opts })

it('keyboard shortcuts', () => {
  const ctx = makeCtx({ current: { id: 4 } })
  render(<SelectionProvider><MemoryRouter><Keys ctx={ctx} /></MemoryRouter></SelectionProvider>)
  press(' '); expect(ctx.toggle).toHaveBeenCalled()
  press('ArrowRight'); expect(ctx.seek).toHaveBeenLastCalledWith(40)
  press('ArrowLeft'); expect(ctx.seek).toHaveBeenLastCalledWith(20)
  press('ArrowRight', { shiftKey: true }); expect(ctx.next).toHaveBeenCalled()
  press('ArrowUp'); expect(ctx.setVolume).toHaveBeenLastCalledWith(0.6)
  press('m'); expect(ctx.setVolume).toHaveBeenLastCalledWith(0)
  press('l'); expect(ctx.toggleFav).toHaveBeenCalledWith(4)
  press('?'); expect(screen.getByRole('dialog', { name: 'Keyboard shortcuts' })).toBeTruthy()
  press('Escape'); expect(screen.queryByRole('dialog')).toBeNull()
})

it('shortcuts are ignored while typing in a box', () => {
  const ctx = makeCtx()
  render(<SelectionProvider><MemoryRouter><Keys ctx={ctx} /></MemoryRouter></SelectionProvider>)
  const box = screen.getByLabelText('box'); box.focus()
  fireEvent.keyDown(box, { key: ' ' }); fireEvent.keyDown(box, { key: 'm' })
  expect(ctx.toggle).not.toHaveBeenCalled(); expect(ctx.setVolume).not.toHaveBeenCalled()
})

const dropOn = async (el, ids) => {
  const data = { [DRAG_TYPE]: JSON.stringify(ids) }
  const dataTransfer = { types: [DRAG_TYPE], getData: (t) => data[t] || '', dropEffect: '' }
  fireEvent.dragOver(el, { dataTransfer })
  await act(async () => { fireEvent.drop(el, { dataTransfer }) })
}

it('dropping songs on a playlist adds the ones not in it yet; on Liked Songs likes them', async () => {
  const ctx = makeCtx({ favs: new Set([2]) })
  render(<MemoryRouter><LibraryPanel ctx={ctx} /></MemoryRouter>)
  await dropOn(screen.getByText('Melody').closest('a'), [3, 4])
  expect(ctx.addToPlaylist.mock.calls).toEqual([[7, 3]])
  expect(ctx.say).toHaveBeenLastCalledWith('Added 1 song to “Melody”')
  await dropOn(screen.getByText('Liked Songs').closest('a'), [1, 2])
  expect(ctx.toggleFav.mock.calls).toEqual([[1]])
})

it('a playlist with its own picture shows it instead of the songs’ pictures', () => {
  render(<MemoryRouter><LibraryPanel ctx={makeCtx()} /></MemoryRouter>)
  const imgs = [...screen.getByText('Melody').closest('a').querySelectorAll('img')]
  expect(imgs.map((i) => i.getAttribute('src'))).toEqual(['http://api/api/playlists/7/cover?v=abc'])
})
