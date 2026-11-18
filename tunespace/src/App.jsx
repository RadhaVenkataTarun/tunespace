import { useEffect, useState } from 'react'
import { Routes, Route } from 'react-router-dom'
import Sidebar from './components/Sidebar'
import BottomNav from './components/BottomNav'
import PlayerBar from './components/PlayerBar'
import QueuePanel from './components/QueuePanel'
import EditSong from './components/EditSong'
import NowPlaying from './components/NowPlaying'
import SearchBar from './components/SearchBar'
import { usePlayer } from './player'
import { Home, MyLibrary, Albums, Artists, Playlists, Favourites, Recent, SettingsPage, PlaylistDetail, SearchPage } from './pages'

export default function App() {
  const ctx = usePlayer()
  const [offline, setOffline] = useState(!navigator.onLine)
  const [offlineSmall, setOfflineSmall] = useState(false) // the Offline bar was closed: show only a small tag
  useEffect(() => {
    const on = () => setOffline(false), off = () => setOffline(true)
    window.addEventListener('online', on); window.addEventListener('offline', off)
    return () => { window.removeEventListener('online', on); window.removeEventListener('offline', off) }
  }, [])
  return (
    <div className="h-dvh flex">
      <Sidebar />
      <div className="flex min-w-0 flex-1 flex-col">
      <SearchBar />
      <main className="flex-1 overflow-y-auto px-4 md:px-8 pb-64 md:pb-32 pt-2">
        <Routes>
          <Route path="/" element={<Home ctx={ctx} />} />
          <Route path="/search" element={<SearchPage ctx={ctx} />} />
          <Route path="/library" element={<MyLibrary ctx={ctx} />} />
          <Route path="/albums" element={<Albums ctx={ctx} />} />
          <Route path="/artists" element={<Artists ctx={ctx} />} />
          <Route path="/playlists" element={<Playlists ctx={ctx} />} />
          <Route path="/playlists/:id" element={<PlaylistDetail ctx={ctx} />} />
          <Route path="/favourites" element={<Favourites ctx={ctx} />} />
          <Route path="/recent" element={<Recent ctx={ctx} />} />
          <Route path="/settings" element={<SettingsPage ctx={ctx} />} />
        </Routes>
      </main>
      </div>
      {(offline || (!ctx.online && ctx.songs.length > 0)) && (offlineSmall ? (
        <button onClick={() => setOfflineSmall(false)} aria-label="Offline: show details"
          className="fixed z-40 bottom-[calc(8.6rem+env(safe-area-inset-bottom))] md:bottom-28 left-4 md:left-72 flex items-center gap-2 rounded-full bg-raised border border-line px-3 py-1.5 text-xs font-semibold shadow-lg">
          <span className={`h-2 w-2 rounded-full ${ctx.connecting ? 'bg-accent animate-pulse' : 'bg-amber-400'}`} /> {ctx.connecting ? 'Connecting' : 'Offline'}
        </button>
      ) : (
        <div role="status" className="fixed z-40 bottom-[calc(8.6rem+env(safe-area-inset-bottom))] md:bottom-28 inset-x-4 md:left-72 md:right-auto md:max-w-md flex items-center justify-between gap-3 rounded-lg bg-raised border border-line px-4 py-2 text-sm shadow-lg">
          {ctx.connecting
            ? <span className="flex items-center gap-2"><span className="h-3 w-3 shrink-0 animate-spin rounded-full border-2 border-accent border-t-transparent" /><span><b>Waking up the server…</b> <span className="text-mute">Songs on this device play right away; the rest in a moment.</span></span></span>
            : <span><b>Offline.</b> <span className="text-mute">Songs on this phone can play; changes are sent when you are back online.</span></span>}
          <span className="flex shrink-0 items-center gap-1">
            <button onClick={() => ctx.reconnect()} className="px-2 py-1 font-semibold text-accent">Try again</button>
            <button onClick={() => setOfflineSmall(true)} aria-label="Close" className="px-2 py-1 text-lg leading-none text-mute hover:text-ink">✕</button>
          </span>
        </div>
      ))}
      {ctx.dl && (
        <div role="status" className="fixed z-40 top-4 inset-x-4 md:left-72 md:right-auto md:w-96 rounded-lg bg-raised border border-line px-4 py-3 text-sm shadow-lg">
          <div className="flex items-center justify-between gap-3">
            <span>Downloading {Math.min(ctx.dl.done + 1, ctx.dl.total)} of {ctx.dl.total}… <span className="text-mute">keep the app open</span></span>
            <button onClick={ctx.stopDownloads} className="shrink-0 font-semibold text-accent">Stop</button>
          </div>
          <div className="mt-2 h-1.5 rounded-full bg-line"><div className="h-1.5 rounded-full bg-accent transition-all" style={{ width: `${(ctx.dl.done / ctx.dl.total) * 100}%` }} /></div>
        </div>
      )}
      {ctx.notice && (
        <button onClick={() => ctx.setNotice('')} role="status" className="fixed z-50 top-4 inset-x-4 md:left-72 rounded-lg bg-raised border border-line px-4 py-3 text-left text-sm shadow-lg">
          {ctx.notice} <span className="text-mute">(tap to dismiss)</span>
        </button>
      )}
      {ctx.toast && (
        <p role="status" className="pointer-events-none fixed z-50 bottom-56 md:bottom-28 left-1/2 -translate-x-1/2 max-w-[90vw] truncate rounded-full bg-ink px-4 py-2 text-sm font-semibold text-bg shadow-lg">{ctx.toast}</p>
      )}
      {ctx.queueOpen && <QueuePanel ctx={ctx} />}
      {ctx.editing && <EditSong key={ctx.editing.id} ctx={ctx} />}
      {ctx.nowOpen && <NowPlaying ctx={ctx} />}
      <PlayerBar ctx={ctx} />
      <BottomNav />
    </div>
  )
}
