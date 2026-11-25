import { useEffect, useRef } from 'react'

// The phone's back gesture/button closes whatever is open on top (the full-screen player, the queue, a menu panel,
// selecting songs …) instead of leaving the app: while it is open it adds one step to the back history.
// Closing it with its own button removes that step again, so the history stays tidy.
// Steps removed by the app itself (a pop-up closed with its own button) are not "back" presses: they are counted here,
// and a pop-up opening at that same moment waits until the removal has finished before adding its own step.
// (Without this, closing the full-screen player and opening the queue together made the queue close at once.)
let ownBacks = 0
let fromApp = false // the current popstate was caused by the app removing a step
let settled = Promise.resolve()
let removing = false // a step removal is on its way
if (typeof window !== 'undefined') {
  window.addEventListener('popstate', () => { // registered first, so it runs before the pop-ups' own listeners
    fromApp = ownBacks > 0
    if (fromApp) ownBacks -= 1
  })
}
const removeStep = () => {
  ownBacks += 1
  removing = true
  settled = new Promise((resolve) => {
    const done = () => { window.removeEventListener('popstate', done); clearTimeout(t); removing = false; resolve() }
    const t = setTimeout(done, 400) // never wait forever
    window.addEventListener('popstate', done)
  })
  window.history.back()
}

export function useBackStep(open, onBack) {
  const handler = useRef(onBack)
  handler.current = onBack
  useEffect(() => {
    if (!open) return
    const mark = `ts${Math.random().toString(36).slice(2)}`
    let added = false, viaBack = false, gone = false
    const onPop = () => {
      if (fromApp) return // the app tidying its history, not you pressing back
      if (window.history.state?.tsStep === mark) return // a layer above this one closed: this one stays
      viaBack = true
      handler.current()
    }
    const add = () => {
      if (gone) return
      window.history.pushState({ ...(window.history.state || {}), tsStep: mark }, '')
      window.addEventListener('popstate', onPop)
      added = true
    }
    if (removing) settled.then(add) // another pop-up is just removing its step: add ours after that
    else add()
    return () => {
      gone = true
      if (!added) return
      window.removeEventListener('popstate', onPop)
      if (!viaBack && window.history.state?.tsStep === mark) removeStep() // closed with its own button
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
