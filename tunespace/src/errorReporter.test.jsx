// TuneSpace Doctor: errors in the app reach the server (without secrets), a crashed screen shows a friendly message.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, cleanup } from '@testing-library/react'

vi.mock('./api', () => ({ API_ORIGIN: 'http://api' }))
const { reportError, installErrorReporter, resetReporter } = await import('./errorReporter')
const { default: ErrorBoundary } = await import('./components/ErrorBoundary')

const sentBodies = () => globalThis.fetch.mock.calls.map(([, opts]) => JSON.parse(opts.body))

beforeEach(() => { resetReporter(); globalThis.fetch = vi.fn(() => Promise.resolve({ ok: true })) })
afterEach(() => cleanup())

describe('error reporter', () => {
  it('sends an error to /api/client-errors', () => {
    expect(reportError('error', new TypeError("Cannot read properties of undefined (reading 'title')"))).toBe(true)
    const [url, opts] = globalThis.fetch.mock.calls[0]
    expect(url).toBe('http://api/api/client-errors')
    expect(opts.method).toBe('POST'); expect(opts.keepalive).toBe(true)
    const body = sentBodies()[0]
    expect(body.kind).toBe('error'); expect(body.message).toMatch(/reading 'title'/); expect(body.stack).toMatch(/TypeError/)
  })
  it('never sends tokens', () => {
    const e = new Error('failed http://api/api/songs/3/audio?mt=SECRET123&try=1 with Bearer abc.def')
    reportError('error', e)
    const text = JSON.stringify(sentBodies())
    expect(text).not.toMatch(/SECRET123|abc\.def/)
    expect(text).toMatch(/mt=\[hidden\]/)
  })
  it('the same error goes once a minute, and at most 10 per opening', () => {
    expect(reportError('error', new Error('same'))).toBe(true)
    expect(reportError('error', new Error('same'))).toBe(false)
    for (let k = 0; k < 15; k++) reportError('error', new Error(`other ${k}`))
    expect(globalThis.fetch).toHaveBeenCalledTimes(10)
  })
  it('ignores errors that are not TuneSpace bugs', () => {
    expect(reportError('error', 'Script error.')).toBe(false)
    expect(reportError('rejection', Object.assign(new Error('play() failed'), { name: 'NotAllowedError', message: 'NotAllowedError: play() failed' }))).toBe(false)
    expect(globalThis.fetch).not.toHaveBeenCalled()
  })
  it('catches uncaught errors and unhandled promise failures', () => {
    installErrorReporter()
    window.dispatchEvent(new ErrorEvent('error', { error: new Error('uncaught one'), message: 'uncaught one' }))
    const ev = new Event('unhandledrejection'); ev.reason = new Error('nobody caught me')
    window.dispatchEvent(ev)
    expect(sentBodies().map((b) => [b.kind, b.message])).toEqual([['error', 'uncaught one'], ['rejection', 'nobody caught me']])
  })
  it('a failing report never causes a new error', () => {
    globalThis.fetch = vi.fn(() => Promise.reject(new TypeError('offline')))
    expect(() => reportError('error', new Error('x'))).not.toThrow()
  })
})

describe('error boundary', () => {
  it('a crashed screen shows a friendly message and is reported as a crash', () => {
    const Broken = () => { throw new Error('screen broke') }
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {}) // React prints the error; keep the test output clean
    const { getByRole } = render(<ErrorBoundary><Broken /></ErrorBoundary>)
    quiet.mockRestore()
    expect(getByRole('alert').textContent).toMatch(/Something went wrong/)
    const crash = sentBodies().find((b) => b.kind === 'crash')
    expect(crash.message).toBe('screen broke'); expect(crash.component_stack).toMatch(/Broken/)
  })
  it('a working screen is shown as normal', () => {
    const { getByText } = render(<ErrorBoundary><p>Home</p></ErrorBoundary>)
    expect(getByText('Home')).toBeTruthy()
    expect(globalThis.fetch).not.toHaveBeenCalled()
  })
})
