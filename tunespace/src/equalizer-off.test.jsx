// With the equalizer off (the default), playback is exactly as before: no sound processing at all.
import { it, expect, vi } from 'vitest'
import { render, act } from '@testing-library/react'

it('off by default: no sound processing, no change to how songs load', async () => {
  const made = vi.fn()
  window.AudioContext = function () { made() }
  vi.doMock('./api', () => ({ API_ORIGIN: 'http://api', mediaUrl: (u) => u, getAuth: () => ({}), saveAuth: () => {}, api: { get: async () => [], post: async () => ({}) } }))
  const audios = []
  globalThis.Audio = function () { const el = document.createElement('audio'); audios.push(el); return el }
  HTMLMediaElement.prototype.play = function () { this.dispatchEvent(new Event('play')); return Promise.resolve() }
  HTMLMediaElement.prototype.load = function () {}
  const { PlayerProvider } = await import('./player')
  render(<PlayerProvider><div /></PlayerProvider>)
  await act(async () => { audios[0].dispatchEvent(new Event('play')) })
  expect(made).not.toHaveBeenCalled()
  expect(audios[0].crossOrigin).toBeNull()
})
