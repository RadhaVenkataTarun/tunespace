import { useEffect, useRef } from 'react'

// The phone's back gesture/button closes whatever is open on top (the full-screen player, the queue, a menu panel,
// selecting songs …) instead of leaving the app: while it is open it adds one step to the back history.
// Closing it with its own button removes that step again, so the history stays tidy.
export function useBackStep(open, onBack) {
  const handler = useRef(onBack)
  handler.current = onBack
  useEffect(() => {
    if (!open) return
    const mark = `ts${Math.random().toString(36).slice(2)}`
    window.history.pushState({ ...(window.history.state || {}), tsStep: mark }, '')
    let viaBack = false
    const onPop = () => {
      if (window.history.state?.tsStep === mark) return // a layer above this one closed: this one stays
      viaBack = true
      handler.current()
    }
    window.addEventListener('popstate', onPop)
    return () => {
      window.removeEventListener('popstate', onPop)
      if (!viaBack && window.history.state?.tsStep === mark) window.history.back() // closed with its own button
    }
  }, [open])
}

// Opening the installed app straight on another page (from a link or after the phone closed it there):
// back goes to Home first, like in other music apps, instead of leaving the app.
export function homeUnderneath() {
  try {
    const installed = window.matchMedia?.('(display-mode: standalone)').matches
    if (!installed || window.location.pathname === '/' || window.history.state?.tsHome) return
    const here = window.location.pathname + window.location.search + window.location.hash
    window.history.replaceState({ tsHome: true }, '', '/')
    window.history.pushState(null, '', here)
  } catch {}
}
