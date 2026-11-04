import { useEffect, useState } from 'react'
import { Download, Share } from 'lucide-react'

// Chrome, Edge and Android fire this once the app is installable. Keep it so the button can use it later.
let deferred = null
window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault()
  deferred = e
  window.dispatchEvent(new Event('tunespace-installable'))
})

export default function InstallApp() {
  const [canPrompt, setCanPrompt] = useState(!!deferred)
  const [installed, setInstalled] = useState(false)
  const standalone = window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true
  const ios = /iphone|ipad|ipod/i.test(navigator.userAgent)

  useEffect(() => {
    const onReady = () => setCanPrompt(true)
    const onInstalled = () => { deferred = null; setCanPrompt(false); setInstalled(true) }
    window.addEventListener('tunespace-installable', onReady)
    window.addEventListener('appinstalled', onInstalled)
    return () => { window.removeEventListener('tunespace-installable', onReady); window.removeEventListener('appinstalled', onInstalled) }
  }, [])

  const install = async () => {
    if (!deferred) return
    deferred.prompt()
    await deferred.userChoice
    deferred = null
    setCanPrompt(false)
  }

  return (
    <section className="mt-6 max-w-xl rounded-xl bg-surface p-5">
      <p className="flex items-center gap-2 font-bold"><Download size={18} /> Install TuneSpace</p>
      {standalone || installed ? (
        <p className="mt-2 text-sm text-mute">TuneSpace is installed on this device.</p>
      ) : canPrompt ? (
        <>
          <p className="mt-2 text-sm text-mute">Add TuneSpace to this device like an app, with its own window and icon.</p>
          <button onClick={install} className="mt-3 rounded-full bg-accent text-bg px-5 py-2 font-bold">Install app</button>
        </>
      ) : ios ? (
        <p className="mt-2 text-sm text-mute">On iPhone or iPad: tap <Share size={14} className="inline -mt-1" /> Share in Safari, then <b>Add to Home Screen</b>.</p>
      ) : (
        <p className="mt-2 text-sm text-mute">
          Open your browser menu and choose <b>Install app</b> (Chrome or Edge) or <b>Add to Home screen</b> (Android).
          The install option only appears on the built app over HTTPS or localhost, not in development mode.
        </p>
      )}
    </section>
  )
}
