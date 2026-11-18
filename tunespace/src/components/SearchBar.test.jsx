// The light around the search box plays only the first time a search box is tapped after the app opens.
import { it, expect, beforeEach, afterEach, vi } from 'vitest'
import { render, cleanup, fireEvent, screen, act } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import SearchBar, { resetGlowForTests } from './SearchBar'

beforeEach(() => { resetGlowForTests(); vi.useFakeTimers() })
afterEach(() => { cleanup(); vi.useRealTimers() })
const box = () => screen.getByLabelText('Search').closest('label')

it('plays once, then the box is plain; tapping again keeps it plain', () => {
  render(<MemoryRouter><SearchBar /></MemoryRouter>)
  expect(box().className).not.toMatch(/ts-glow-run/)
  fireEvent.focus(screen.getByLabelText('Search'))
  expect(box().className).toMatch(/ts-glow-run/) // the light runs
  act(() => { vi.advanceTimersByTime(3000) })
  expect(box().className).not.toMatch(/ts-glow-run/) // gone after 2.8 s
  fireEvent.blur(screen.getByLabelText('Search'))
  fireEvent.focus(screen.getByLabelText('Search'))
  expect(box().className).not.toMatch(/ts-glow-run/) // not again
})

it('once used, another search box on another page does not play it either', () => {
  render(<MemoryRouter><SearchBar /></MemoryRouter>)
  fireEvent.focus(screen.getByLabelText('Search'))
  cleanup()
  render(<MemoryRouter><SearchBar /></MemoryRouter>) // e.g. a different page with a search box
  fireEvent.focus(screen.getByLabelText('Search'))
  expect(box().className).not.toMatch(/ts-glow-run/)
})
