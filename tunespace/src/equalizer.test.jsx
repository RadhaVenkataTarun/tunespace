// The equalizer: off by default and then untouched; when switched on, the sound goes through bass/middle/treble.
import { it, expect, vi } from 'vitest'
import { render, act } from '@testing-library/react'

it('switched on (and the app restarted): filters are used and follow the sliders', async () => {
  localStorage.setItem('tunespace_eq', JSON.stringify({ on: true, bass: 6, mid: 0, treble: -2 }))
  const filters = []
  class FakeContext {
    constructor() { this.state = 'running'; this.destination = {} }
    createMediaElementSource() { return { connect: vi.fn() } }
    createBiquadFilter() { const f = { type: '', frequency: { value: 0 }, Q: { value: 0 }, gain: { value: 0 }, connect: vi.fn() }; filters.push(f); return f }
    resume() { return Promise.resolve() }
  }
  window.AudioContext = FakeContext
  vi.doMock('./api', () => ({ API_ORIGIN: 'http://api', mediaUrl: (u) => u, getAuth: () => ({}), saveAuth: () => {}, api: { get: async () => [], post: async () => ({}) } }))
  const audios = []
  globalThis.Audio = function () { const el = document.createElement('audio'); audios.push(el); return el }
  HTMLMediaElement.prototype.play = function () { this.dispatchEvent(new Event('play')); return Promise.resolve() }
  HTMLMediaElement.prototype.pause = function () {}
  HTMLMediaElement.prototype.load = function () {}
  const { PlayerProvider, saveEq } = await import('./player')
  render(<PlayerProvider><div /></PlayerProvider>)
  expect(audios[0].crossOrigin).toBe('anonymous')
  await act(async () => { audios[0].dispatchEvent(new Event('play')) })
  expect(filters.map((f) => f.type)).toEqual(['lowshelf', 'peaking', 'highshelf'])
  expect(filters.map((f) => f.gain.value)).toEqual([6, 0, -2])
  act(() => { saveEq({ bass: 3, treble: 4 }) })
  expect(filters.map((f) => f.gain.value)).toEqual([3, 0, 4])
  act(() => { saveEq({ on: false }) })
  expect(filters.map((f) => f.gain.value)).toEqual([0, 0, 0]) // flat at once; fully off after a restart
})
