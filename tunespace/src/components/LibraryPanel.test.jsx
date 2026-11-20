// "Your Library" panel and the Now playing panel. Run with `npm test`.
import { it, expect, vi, afterEach, beforeEach } from 'vitest'
import { render, cleanup, fireEvent, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
vi.mock('../api', () => ({ getAuth: () => ({ username: 'tarun' }), mediaUrl: (u) => u }))
const { default: LibraryPanel } = await import('./LibraryPanel')
const { default: NowPlayingPanel } = await import('./NowPlayingPanel')

const song = (id, title, artist, album, cover) => ({ id, title, artist, album, cover, hue: id * 30 })
const songs = [
  song(1, 'Bang Bang', 'Haricharan', 'Premam', 'c1'), song(2, 'Kesariya', 'Arijit', 'Brahmastra', 'c2'),
  song(3, 'Hangova', 'Anirudh', 'DC', 'c3'), song(4, 'Ramuloo', 'Anurag', 'AVPL', 'c4'), song(5, 'Merise', 'Haricharan', 'Hello', null),
]
const ctx = (over = {}) => ({
  songs, favs: new Set([1]), recent: [songs[2], songs[0]],
  playlists: [{ id: 1, name: 'Melody', song_ids: [1, 2, 3, 4] }, { id: 2, name: 'Vibe', song_ids: [3] }, { id: 3, name: 'Bgm Songs', song_ids: [5] }],
  createPlaylist: vi.fn(), addFiles: vi.fn(), ...over,
})
const names = () => screen.getAllByRole('listitem').map((li) => li.querySelector('span span')?.textContent)
beforeEach(() => localStorage.clear())
afterEach(() => cleanup())

it('shows Liked Songs and the shortcuts pinned first, then playlists played most recently', () => {
  render(<MemoryRouter><LibraryPanel ctx={ctx()} /></MemoryRouter>)
  expect(names()).toEqual(['Liked Songs', 'All songs', 'Recently played', 'Your stats', 'Vibe', 'Melody', 'Bgm Songs'])
  expect(screen.getAllByText('Playlist • tarun').length).toBe(4)
})

it('a playlist with four different pictures gets the four-picture cover', () => {
  const { container } = render(<MemoryRouter><LibraryPanel ctx={ctx()} /></MemoryRouter>)
  const melody = screen.getByText('Melody').closest('a')
  expect(melody.querySelectorAll('img').length).toBe(4)
  expect(screen.getByText('Vibe').closest('a').querySelectorAll('img').length).toBe(1)
  expect(container.querySelector('a[href="/playlists/1"]')).not.toBeNull() // opens the normal playlist page
})

it('chips show artists or albums; sorting and searching work', () => {
  render(<MemoryRouter><LibraryPanel ctx={ctx()} /></MemoryRouter>)
  fireEvent.click(screen.getByText('Artists'))
  expect(names()).toContain('Haricharan')
  expect(names()).not.toContain('Melody')
  fireEvent.click(screen.getByLabelText('Show everything'))
  fireEvent.click(screen.getByText('Recents'))
  fireEvent.click(screen.getByText('Alphabetical'))
  expect(names().slice(4)).toEqual(['Bgm Songs', 'Melody', 'Vibe'])
  fireEvent.click(screen.getByLabelText('Search your library'))
  fireEvent.change(screen.getByLabelText('Search in Your Library'), { target: { value: 'mel' } })
  expect(names()).toEqual(['Melody'])
})

it('the phone version has its own header with Create', () => {
  render(<MemoryRouter><LibraryPanel ctx={ctx()} mobile /></MemoryRouter>)
  expect(screen.getByRole('heading', { name: 'Your Library' })).toBeTruthy()
  expect(screen.getByLabelText('Settings').textContent).toBe('T')
  fireEvent.click(screen.getByLabelText('Create'))
  expect(screen.getByText('Playlist')).toBeTruthy(); expect(screen.getByText('Add songs')).toBeTruthy()
})

it('Now playing shows the song and what comes next; nothing when no song is loaded', () => {
  const c = { current: songs[0], queue: songs, index: 0, playing: true, repeat: 'off', favs: new Set([1]), toggleFav: vi.fn(), jump: vi.fn(), setQueueOpen: vi.fn() }
  render(<MemoryRouter><NowPlayingPanel ctx={c} onClose={() => {}} /></MemoryRouter>)
  expect(screen.getByText('Now playing')).toBeTruthy()
  expect(screen.getAllByText('Bang Bang').length).toBeGreaterThan(0)
  const next = screen.getByText('Next in queue').closest('div').parentElement
  expect(within(next).getByText('Kesariya')).toBeTruthy()
  fireEvent.click(within(next).getByText('Kesariya'))
  expect(c.jump).toHaveBeenCalledWith(1)
  cleanup()
  const { container } = render(<MemoryRouter><NowPlayingPanel ctx={{ ...c, current: { id: 0 }, queue: [] }} onClose={() => {}} /></MemoryRouter>)
  expect(container.textContent).toBe('')
})
