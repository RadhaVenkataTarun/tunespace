// Song "..." menu: a bottom panel on phones (always fully visible), a dropdown on computers. Run with `npm test`.
import { it, expect, vi, afterEach } from 'vitest'
import { render, cleanup, fireEvent, screen } from '@testing-library/react'
import SongMenu from './SongMenu'

const song = { id: 3, title: 'Chuttamalle', artist: 'Shilpa Rao', hue: 10, cover: null }
const makeCtx = () => ({
  playNext: vi.fn(), addToQueue: vi.fn(), setEditing: vi.fn(), deleteSong: vi.fn(), addToPlaylist: vi.fn(), createPlaylist: vi.fn(),
  playlists: [{ id: 1, name: 'BGM songs', song_ids: [] }, { id: 2, name: 'Melody', song_ids: [3] }],
})
const screenWidth = (w) => { window.matchMedia = (q) => ({ matches: w >= 768 && /min-width: 768px/.test(q) }) }
afterEach(() => cleanup())

it('on a phone it opens as a full-width panel at the bottom, over everything', () => {
  screenWidth(390); const ctx = makeCtx()
  const { container } = render(<SongMenu song={song} ctx={ctx} />)
  fireEvent.click(screen.getByLabelText('More options'))
  const panel = screen.getByRole('menu')
  expect(container.contains(panel)).toBe(false) // drawn on the page itself, so nothing can cut it off
  expect(panel.closest('.fixed.inset-0')).not.toBeNull()
  for (const t of ['Chuttamalle', 'Play next', 'Add to queue', 'Edit details and picture', 'Delete song', 'New playlist…', 'BGM songs', 'Melody']) {
    expect(panel.textContent).toContain(t)
  }
  fireEvent.click(screen.getByText('Play next'))
  expect(ctx.playNext).toHaveBeenCalledWith(song)
  expect(screen.queryByRole('menu')).toBeNull()
})

it('on a phone, tapping the dark area or Close shuts it', () => {
  screenWidth(390); render(<SongMenu song={song} ctx={makeCtx()} />)
  fireEvent.click(screen.getByLabelText('More options'))
  fireEvent.pointerDown(screen.getByRole('menu').parentElement)
  expect(screen.queryByRole('menu')).toBeNull()
  fireEvent.click(screen.getByLabelText('More options'))
  fireEvent.click(screen.getByLabelText('Close'))
  expect(screen.queryByRole('menu')).toBeNull()
})

it('tapping an option inside the panel works (it does not close first)', () => {
  screenWidth(390); const ctx = makeCtx(); render(<SongMenu song={song} ctx={ctx} />)
  fireEvent.click(screen.getByLabelText('More options'))
  const opt = screen.getByText('BGM songs').closest('button')
  fireEvent.pointerDown(opt); fireEvent.click(opt)
  expect(ctx.addToPlaylist).toHaveBeenCalledWith(1, 3)
})

it('on a computer it stays a small dropdown next to the button', () => {
  screenWidth(1280); const { container } = render(<SongMenu song={song} ctx={makeCtx()} />)
  fireEvent.click(screen.getByLabelText('More options'))
  expect(container.contains(screen.getByRole('menu'))).toBe(true)
  expect(screen.getByRole('menu').className).toMatch(/absolute/)
})
