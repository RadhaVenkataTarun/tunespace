// Swiping the big picture in the full-screen player changes the song. Run with `npm test`.
import { it, expect, vi, afterEach } from 'vitest'
import { render, cleanup, fireEvent, screen, act } from '@testing-library/react'
if (!window.PointerEvent) window.PointerEvent = class extends MouseEvent { constructor(t, o = {}) { super(t, o); this.pointerId = o.pointerId ?? 1 } }
const { default: NowPlaying } = await import('./NowPlaying')

const songs = [1, 2, 3].map((id) => ({ id, title: `Song ${id}`, artist: 'x', hue: id, cover: null, dur: 200 }))
const makeCtx = (over = {}) => ({
  current: songs[1], queue: songs, index: 1, repeat: 'off', shuffle: false, playing: true, favs: new Set(), time: 10, duration: 200, buffering: false,
  next: vi.fn(), prev: vi.fn(), jump: vi.fn(), toggle: vi.fn(), seek: vi.fn(), toggleFav: vi.fn(), toggleShuffle: vi.fn(), cycleRepeat: vi.fn(),
  setNowOpen: vi.fn(), setQueueOpen: vi.fn(), sleep: null, sleepLeft: null, setSleep: vi.fn(), ...over,
})
afterEach(() => cleanup())
const swipe = async (dx, { dy = 0, ms = 300 } = {}) => {
  const el = screen.getByTestId('swipe-cover')
  Object.defineProperty(el, 'offsetWidth', { value: 320, configurable: true })
  const t0 = Date.now()
  vi.spyOn(Date, 'now').mockReturnValue(t0)
  fireEvent.pointerDown(el, { clientX: 200, clientY: 300, pointerId: 1 })
  fireEvent.pointerMove(el, { clientX: 200 + dx / 2, clientY: 300 + dy / 2, pointerId: 1 })
  fireEvent.pointerMove(el, { clientX: 200 + dx, clientY: 300 + dy, pointerId: 1 })
  Date.now.mockReturnValue(t0 + ms)
  fireEvent.pointerUp(el, { clientX: 200 + dx, clientY: 300 + dy, pointerId: 1 })
  Date.now.mockRestore()
  await act(async () => { await new Promise((r) => setTimeout(r, 220)) })
}

it('swipe left: next song', async () => {
  const ctx = makeCtx(); render(<NowPlaying ctx={ctx} />)
  await swipe(-150)
  expect(ctx.next).toHaveBeenCalled(); expect(ctx.jump).not.toHaveBeenCalled()
})

it('swipe right: straight to the previous song (not just back to the start of this one)', async () => {
  const ctx = makeCtx(); render(<NowPlaying ctx={ctx} />)
  await swipe(150)
  expect(ctx.jump).toHaveBeenCalledWith(0); expect(ctx.prev).not.toHaveBeenCalled()
})

it('a short drag or an up-and-down scroll changes nothing; a quick flick does', async () => {
  const ctx = makeCtx(); render(<NowPlaying ctx={ctx} />)
  await swipe(-40, { ms: 400 }) // short and slow
  await swipe(-30, { dy: 200 }) // mostly vertical
  expect(ctx.next).not.toHaveBeenCalled()
  await swipe(-60, { ms: 80 }) // quick flick
  expect(ctx.next).toHaveBeenCalledTimes(1)
})

it('no song that way: nothing happens (last song, repeat off)', async () => {
  const ctx = makeCtx({ index: 2, current: songs[2] }); render(<NowPlaying ctx={ctx} />)
  await swipe(-200)
  expect(ctx.next).not.toHaveBeenCalled()
})
