// The phone's back gesture closes what is open on top, one step at a time. Run with `npm test`.
import { useState } from 'react'
import { it, expect, afterEach } from 'vitest'
import { render, cleanup, fireEvent, screen, act, waitFor } from '@testing-library/react'
import { BrowserRouter, Routes, Route, Link, useLocation } from 'react-router-dom'
import { useBackStep } from './backstep'

function Popup({ name, onClose }) {
  useBackStep(true, onClose)
  return <div role="dialog" aria-label={name}><button onClick={onClose}>close {name}</button></div>
}
function Where() { return <p data-testid="where">{useLocation().pathname}</p> }
function Page() {
  const [player, setPlayer] = useState(false)
  const [menu, setMenu] = useState(false)
  const swap = () => { setPlayer(false); setMenu(true) } // like the queue button in the full-screen player
  return (
    <>
      <Where />
      <Link to="/library">library</Link>
      <button onClick={() => setPlayer(true)}>open player</button>
      <button onClick={() => setMenu(true)}>open menu</button>
      <button onClick={swap}>player to menu</button>
      {player && <Popup name="player" onClose={() => setPlayer(false)} />}
      {menu && <Popup name="menu" onClose={() => setMenu(false)} />}
    </>
  )
}
const app = () => render(<BrowserRouter><Routes><Route path="*" element={<Page />} /></Routes></BrowserRouter>)
const back = () => act(async () => { window.history.back() })
const soon = (check) => waitFor(check, { timeout: 2000 }) // waits until true: works on slow computers too
const where = () => screen.getByTestId('where').textContent
afterEach(() => cleanup())

it('back closes the pop-up and stays on the page; the next back goes to the previous page', async () => {
  window.history.replaceState(null, '', '/')
  app()
  fireEvent.click(screen.getByText('library'))
  expect(where()).toBe('/library')
  fireEvent.click(screen.getByText('open player'))
  expect(screen.getByRole('dialog', { name: 'player' })).toBeTruthy()
  await back()
  await soon(() => expect(screen.queryByRole('dialog')).toBeNull())
  expect(where()).toBe('/library') // still on the same page
  await back()
  await soon(() => expect(where()).toBe('/')) // now one page back
})

it('closing with its own button leaves no extra back step', async () => {
  window.history.replaceState(null, '', '/')
  app()
  fireEvent.click(screen.getByText('library'))
  const before = window.history.length
  fireEvent.click(screen.getByText('open player'))
  fireEvent.click(screen.getByText('close player'))
  await soon(() => expect(window.history.state?.tsStep).toBeUndefined()) // its step is removed
  await back()
  await soon(() => expect(where()).toBe('/')) // one back = one page, no dead step in between
  expect(window.history.length).toBeGreaterThanOrEqual(before)
})

it('two pop-ups on top of each other close one at a time', async () => {
  window.history.replaceState(null, '', '/')
  app()
  fireEvent.click(screen.getByText('open player'))
  fireEvent.click(screen.getByText('open menu'))
  await back()
  await soon(() => expect(screen.queryByRole('dialog', { name: 'menu' })).toBeNull())
  expect(screen.getByRole('dialog', { name: 'player' })).toBeTruthy()
  await back()
  await soon(() => expect(screen.queryByRole('dialog')).toBeNull())
})

it('closing one pop-up and opening another at the same moment keeps the new one open', async () => {
  window.history.replaceState(null, '', '/')
  app()
  fireEvent.click(screen.getByText('open player'))
  fireEvent.click(screen.getByText('player to menu'))
  await soon(() => expect(window.history.state?.tsStep).toBeTruthy()) // the menu's step is in place
  await act(async () => { await new Promise((r) => setTimeout(r, 300)) }) // give a wrong close the chance to happen
  expect(screen.queryByRole('dialog', { name: 'player' })).toBeNull()
  expect(screen.getByRole('dialog', { name: 'menu' })).toBeTruthy() // stays open (this was the bug)
  await back()
  await soon(() => expect(screen.queryByRole('dialog')).toBeNull()) // and back closes it
})
