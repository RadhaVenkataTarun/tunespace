import { StrictMode, useCallback, useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import App from './App'
import AuthScreen from './components/AuthScreen'
import ErrorBoundary from './components/ErrorBoundary'
import { installErrorReporter } from './errorReporter'
import { PlayerProvider } from './player'
import { API_ORIGIN, api, getAuth, hasAuth, saveAuth, setLogoutHandler } from './api'
import { hasLibrary } from './offline'
import { homeUnderneath } from './backstep'
import './index.css'

// A hosted copy built without VITE_API_ORIGIN would try to talk to the visitor's own computer.
const misbuilt = import.meta.env.PROD && !['localhost', '127.0.0.1'].includes(window.location.hostname) && API_ORIGIN.includes('localhost')

function Gate() {
  const [state, setState] = useState('loading') // loading | offline | setup | login | ready
  const [needsCode, setNeedsCode] = useState(false)

  const check = useCallback(async () => {
    // Used before on this device: open at once with the saved library; the login is confirmed in the background
    // (an expired login still leads to the login screen as soon as the server answers).
    setState(hasAuth() && hasLibrary() ? 'ready' : 'loading')
    try {
      const { setup_needed, setup_code_required } = await api.get('/auth/status')
      setNeedsCode(!!setup_code_required)
      if (setup_needed) { saveAuth(null); return setState('setup') }
      if (!hasAuth()) return setState('login')
      await api.get('/auth/me')
      const { media_token } = await api.post('/auth/media-token')
      saveAuth({ ...getAuth(), media_token })
      setState('ready')
    } catch (e) {
      if (e.message !== 'server not reachable') return setState('login')
      // No connection, but you were logged in on this phone and your library is saved here: open it offline.
      setState(hasAuth() && hasLibrary() ? 'ready' : 'offline')
    }
  }, [])

  useEffect(() => { setLogoutHandler(() => setState('login')); check() }, [check])

  // Keep the song-link token fresh while the app stays open.
  useEffect(() => {
    if (state !== 'ready') return
    const id = setInterval(() => {
      api.post('/auth/media-token').then(({ media_token }) => saveAuth({ ...getAuth(), media_token })).catch(() => {})
    }, 60 * 60 * 1000)
    return () => clearInterval(id)
  }, [state])

  if (state === 'loading') return <p className="min-h-dvh grid place-items-center p-6 text-center text-mute">Waking up the server… on free hosting the first start can take up to a minute.</p>
  if (state === 'offline') {
    return (
      <main className="min-h-dvh grid place-items-center p-6 text-center">
        <div className="max-w-sm">
          <h1 className="text-2xl font-extrabold">Cannot reach the server</h1>
          <p className="mt-2 text-mute">Check your internet connection and try again. On a free host the first start can take about a minute. (Once you have used the app online on this phone, it also opens without internet.)</p>
          {misbuilt && <p className="mt-3 text-sm text-red-300">This copy of the app was built without its server address. In Render, set VITE_API_ORIGIN on the static site and deploy again.</p>}
          <button onClick={check} className="mt-5 rounded-full bg-accent text-bg px-6 py-2.5 font-bold">Try again</button>
        </div>
      </main>
    )
  }
  if (state === 'setup' || state === 'login') return <AuthScreen setup={state === 'setup'} needsCode={needsCode} onDone={check} />
  return (
    <PlayerProvider>
      <App />
    </PlayerProvider>
  )
}

// The service worker makes the app installable and available offline. It is only used in the built app.
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => navigator.serviceWorker.register('/sw.js').catch(() => {}))
  navigator.serviceWorker.addEventListener('message', (e) => {
    if (e.data?.type === 'tunespace-update') window.dispatchEvent(new Event('tunespace-update-ready'))
  })
}

function Root() {
  return <Gate /> // (the opening animation is part of index.html, so it starts before the app does)
}

installErrorReporter() // TuneSpace Doctor: report errors in the app to the server
homeUnderneath() // installed app opened on another page: back goes to Home first
createRoot(document.getElementById('root')).render(
  <StrictMode>
    <ErrorBoundary>
      <BrowserRouter>
        <Root />
      </BrowserRouter>
    </ErrorBoundary>
  </StrictMode>
)
