// TuneSpace Doctor: tells the server about errors in the app itself, so they show up as issues.
// Catches uncaught errors (window "error"), promises that failed with nobody handling them ("unhandledrejection")
// and whole screens that crashed (reported by ErrorBoundary.jsx).
// It never sends passwords, tokens or song links, never shows anything to you, and never slows the app down:
// reports are small, limited in number, and a failed report is simply dropped.
import { API_ORIGIN } from './api'
import { BUILD_TIME } from './version'

const MAX_PER_PAGE = 10          // reports per opening of the app
const SAME_AGAIN_AFTER = 60000   // the same error is reported at most once a minute
let sent = 0
const lastSent = new Map()

// Errors that are not TuneSpace's: browser extensions, cross-site scripts, harmless browser warnings,
// and the phone refusing to start sound (handled by the player).
const IGNORE = [/^Script error\.?$/i, /ResizeObserver loop/i, /extension:\/\//i, /NotAllowedError/i, /AbortError/i, /The play\(\) request was interrupted/i]

// Hides anything that looks like a login or media token before a report leaves the device.
const clean = (text = '') => String(text).replace(/([?&](?:mt|token)=)[^&\s"']+/gi, '$1[hidden]').replace(/Bearer\s+[\w.-]+/g, 'Bearer [hidden]')

export function reportError(kind, error, extra = {}) {
  try {
    const message = clean(error?.message || (typeof error === 'string' ? error : String(error ?? 'Unknown error')))
    if (!message || IGNORE.some((r) => r.test(message))) return false
    const key = `${kind}|${message}`
    const now = Date.now()
    if (sent >= MAX_PER_PAGE || now - (lastSent.get(key) ?? -Infinity) < SAME_AGAIN_AFTER) return false
    sent += 1
    lastSent.set(key, now)
    const body = {
      kind,
      message: message.slice(0, 2000),
      stack: clean(error?.stack || '').slice(0, 10000),
      component_stack: clean(extra.componentStack || '').slice(0, 5000),
      url: clean(window.location.href.split('#')[0]).slice(0, 500),
      version: String(BUILD_TIME || 'development').slice(0, 100),
    }
    // keepalive: the report still arrives if the app is being closed
    fetch(`${API_ORIGIN}/api/client-errors`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), keepalive: true })
      .catch(() => {})
    return true
  } catch {
    return false // reporting must never cause a new error
  }
}

let installed = false
export function installErrorReporter() {
  if (installed || typeof window === 'undefined') return
  installed = true
  window.addEventListener('error', (e) => {
    if (typeof Element !== 'undefined' && e.target instanceof Element) return // a picture or song that failed to load: not a program error
    reportError('error', e.error || e.message)
  })
  window.addEventListener('unhandledrejection', (e) => reportError('rejection', e.reason))
}

// For tests only: start counting again.
export function resetReporter() { sent = 0; lastSent.clear() }
