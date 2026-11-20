// Lyrics, smart playlists, stats. Run with `npm test`.
import { it, expect, vi, afterEach, beforeEach } from 'vitest'
import { render, cleanup, fireEvent, screen, act } from '@testing-library/react'
import { MemoryRouter, Routes, Route } from 'react-router-dom'
const server = vi.hoisted(() => ({ lyrics: null, saved: null, stats: null, smart: null }))
vi.mock('./api', () => ({
  API_ORIGIN: 'http://api', mediaUrl: (u) => u, getAuth: () => ({ username: 'tarun' }), saveAuth: () => {},
  api: {
    get: async (p) => (p.includes('/lyrics') ? server.lyrics : p.startsWith('/stats') ? server.stats : p === '/smart' ? server.smart : null),
    putJson: async (p, body) => { server.saved = body; return { synced: null, plain: body.text, source: 'you' } },
  },
}))
const { parseLrc, lineAt } = await import('./lyrics')
const { default: Lyrics } = await import('./components/Lyrics')
const { SmartPage, StatsPage } = await import('./pages')
const { SelectionProvider } = await import('./selection')

const wait = () => act(async () => { await new Promise((r) => setTimeout(r, 10)) })
beforeEach(() => { localStorage.clear(); Element.prototype.scrollTo = () => {} })
afterEach(() => cleanup())

it('reads synced lyrics, including several times on one line', () => {
  const l = parseLrc('[00:15.50] second\n[00:12.00][01:00.25] first and chorus\nno time here')
  expect(l).toEqual([{ t: 12, line: 'first and chorus' }, { t: 15.5, line: 'second' }, { t: 60.25, line: 'first and chorus' }])
  expect([lineAt(l, 5), lineAt(l, 12.1), lineAt(l, 20), lineAt(l, 61)]).toEqual([-1, 0, 1, 2])
})

const song = { id: 3, title: 'Bang Bang', remote: true }
const ctx = (over = {}) => ({ time: 0, seek: vi.fn(), online: true, say: vi.fn(), songs: [], ...over })

it('synced lyrics: the line being sung is bright; tapping a line jumps there', async () => {
  server.lyrics = { synced: '[00:12.00] hey emayindi\n[00:15.50] premayindi', plain: 'hey emayindi\npremayindi', source: 'lrclib' }
  const c = ctx({ time: 13 })
  const { rerender } = render(<Lyrics ctx={c} song={song} />); await wait()
  expect(screen.getByText('hey emayindi').className).toMatch(/text-ink/)
  expect(screen.getByText('premayindi').className).not.toMatch(/text-ink/)
  rerender(<Lyrics ctx={{ ...c, time: 16 }} song={song} />)
  expect(screen.getByText('premayindi').className).toMatch(/text-ink/)
  fireEvent.click(screen.getByText('hey emayindi'))
  expect(c.seek).toHaveBeenCalledWith(12)
  expect(screen.getByText('Lyrics from LRCLIB')).toBeTruthy()
})

it('no lyrics found: you can add your own', async () => {
  server.lyrics = { synced: null, plain: null, source: 'none' }
  render(<Lyrics ctx={ctx()} song={song} />); await wait()
  expect(screen.getByText('No lyrics found for this song.')).toBeTruthy()
  fireEvent.click(screen.getByText('Add lyrics'))
  fireEvent.change(screen.getByRole('textbox'), { target: { value: 'my words' } })
  await act(async () => { fireEvent.click(screen.getByText('Save')) })
  expect(server.saved).toEqual({ text: 'my words' })
  expect(screen.getByText('my words')).toBeTruthy()
  expect(screen.getByText('Lyrics added by you')).toBeTruthy()
})

it('lyrics stay on the device for offline', async () => {
  server.lyrics = { synced: null, plain: 'kept words', source: 'lrclib' }
  render(<Lyrics ctx={ctx()} song={song} />); await wait(); cleanup()
  server.lyrics = undefined // the server cannot be reached now
  render(<Lyrics ctx={ctx({ online: false })} song={{ ...song, remote: false }} />)
  expect(screen.getByText('kept words')).toBeTruthy()
})

const songs = [1, 2, 3].map((id) => ({ id, title: `Song ${id}`, artist: 'Sid Sriram', album: 'X', hue: id, dur: 180, cover: null, plays: id, remote: true }))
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
