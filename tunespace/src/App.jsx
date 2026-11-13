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
      {offline && <p role="status" className="fixed z-50 bottom-52 md:bottom-28 inset-x-4 md:left-72 rounded-lg bg-raised border border-line px-4 py-2 text-sm text-center">You are offline. Songs need an internet connection to play.</p>}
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
