// Smart playlists, stats. Run with `npm test`.
import { it, expect, vi, afterEach, beforeEach } from 'vitest'
import { render, cleanup, fireEvent, screen, act } from '@testing-library/react'
import { MemoryRouter, Routes, Route } from 'react-router-dom'
const server = vi.hoisted(() => ({ stats: null, smart: null }))
vi.mock('./api', () => ({
  API_ORIGIN: 'http://api', mediaUrl: (u) => u, getAuth: () => ({ username: 'tarun' }), saveAuth: () => {},
  api: {
    get: async (p) => (p.startsWith('/stats') ? server.stats : p === '/smart' ? server.smart : null),
  },
}))
const { SmartPage, StatsPage } = await import('./pages')
const { SelectionProvider } = await import('./selection')

const wait = () => act(async () => { await new Promise((r) => setTimeout(r, 10)) })
beforeEach(() => { localStorage.clear(); Element.prototype.scrollTo = () => {} })
afterEach(() => cleanup())

const songs = [1, 2, 3].map((id) => ({ id, title: `Song ${id}`, artist: 'Sid Sriram', album: 'X', hue: id, dur: 180, cover: null, plays: id, remote: true }))
const ctx = (over = {}) => ({ time: 0, seek: vi.fn(), online: true, say: vi.fn(), songs: [], ...over })
const full = (over = {}) => ({ ...ctx(), songs, playlists: [], favs: new Set(), current: { id: 0 }, playing: false, kept: new Set(), pinned: new Set(), play: vi.fn(), shufflePlay: vi.fn(), addToQueue: vi.fn(), download: vi.fn(), toggleFav: vi.fn(), ...over })

it('smart playlist page shows its songs in order', async () => {
  server.smart = { on_repeat: [3, 1], forgotten: [], never_played: [2] }
  render(<SelectionProvider><MemoryRouter initialEntries={['/smart/on-repeat']}><Routes><Route path="/smart/:kind" element={<SmartPage ctx={full()} />} /></Routes></MemoryRouter></SelectionProvider>)
  await wait()
  expect(screen.getByRole('heading', { name: 'On repeat' })).toBeTruthy()
  expect(screen.getAllByRole('listitem').map((li) => li.querySelector('p')?.textContent)).toEqual(['Song 3', 'Song 1'])
})

it('stats page: totals, a bar per day, top singers', async () => {
  const day = (n) => { const d = new Date(Date.now() - n * 86400000); return d.toISOString().slice(0, 10) }
  server.stats = {
    period: 'month', plays: 3, seconds: 5400, songs: 2, singers: 1, history_since: 1,
    top_songs: [{ id: 3, plays: 2 }, { id: 1, plays: 1 }], top_singers: [{ name: 'Sid Sriram', plays: 3 }], top_albums: [{ name: 'X', plays: 3, song_id: 1 }],
    timeline: Array.from({ length: 30 }, (_, i) => ({ label: day(29 - i), seconds: i === 29 ? 5400 : 0 })),
  }
  render(<SelectionProvider><MemoryRouter><StatsPage ctx={full()} /></MemoryRouter></SelectionProvider>)
  await wait()
  expect(screen.getByText('1 h 30 min')).toBeTruthy()
  expect(screen.getByText('Listening per day')).toBeTruthy()
  expect(screen.getByRole('link', { name: /Sid Sriram/ }).getAttribute('href')).toBe('/artist/Sid%20Sriram')
})
