import { useEffect, useState } from 'react'
import { Routes, Route, Link, NavLink, useLocation } from 'react-router-dom'
import { House, AudioLines } from 'lucide-react'
import BottomNav from './components/BottomNav'
import LibraryPanel from './components/LibraryPanel'
import NowPlayingPanel from './components/NowPlayingPanel'
import { getAuth } from './api'

import { SelectionProvider, useSelection } from './selection'
import { useBackStep } from './backstep'
import SelectionBar from './components/SelectionBar'
import { useShortcuts, ShortcutsHelp } from './components/Shortcuts'
import PlayerBar from './components/PlayerBar'
import QueuePanel from './components/QueuePanel'
import EditSong from './components/EditSong'
import NowPlaying from './components/NowPlaying'
import SearchBar from './components/SearchBar'
import { usePlayer } from './player'
import { Home, MyLibrary, Albums, Artists, Playlists, Favourites, Recent, SettingsPage, PlaylistDetail, SearchPage, ArtistPage, AlbumPage, SmartPage, StatsPage } from './pages'

export default function App() {
  return <SelectionProvider><Shell /></SelectionProvider>
}

function Shell() {
  const ctx = usePlayer()
  const [offline, setOffline] = useState(!navigator.onLine)
  const [offlineSmall, setOfflineSmall] = useState(false) // the Offline bar was closed: show only a small tag
  const { pathname } = useLocation()
  const [side, setSide] = useState(() => { try { return localStorage.getItem('tunespace_side') !== 'off' } catch { return true } })
  const toggleSide = () => setSide((v) => { try { localStorage.setItem('tunespace_side', v ? 'off' : 'on') } catch {} return !v })
  const user = getAuth()?.username || ''
  const showSide = side && ctx.current?.id && ctx.queue.length > 0
  const sel = useSelection()
  useEffect(() => { sel.clear() }, [pathname]) // a new page starts with nothing selected
  useBackStep(sel.on, () => sel.clear()) // back stops selecting
  const [help, setHelp] = useState(false)
  const [updateReady, setUpdateReady] = useState(false)
  useEffect(() => {
    const ready = () => setUpdateReady(true)
    window.addEventListener('tunespace-update-ready', ready)
    return () => window.removeEventListener('tunespace-update-ready', ready)
  }, [])
  useShortcuts(ctx, setHelp) // keyboard shortcuts (computers); "?" shows them
  useEffect(() => {
    const on = () => setOffline(false), off = () => setOffline(true)
    window.addEventListener('online', on); window.addEventListener('offline', off)
    return () => { window.removeEventListener('online', on); window.removeEventListener('offline', off) }
  }, [])
  return (
    <div className="h-dvh flex flex-col md:bg-black md:pb-24">
      {/* top bar (computer): logo, home, search, settings */}
      <header className="hidden md:grid shrink-0 grid-cols-[1fr_minmax(0,36rem)_1fr] items-center gap-3 px-4 py-2">
        <Link to="/" className="flex items-center gap-2 text-lg font-extrabold tracking-tight">
          <span className="grid h-9 w-9 place-items-center rounded-xl bg-accent text-bg"><AudioLines size={20} /></span> TuneSpace
        </Link>
        <div className="flex items-center gap-2">
          <NavLink to="/" end aria-label="Home" title="Home"
            className={({ isActive }) => `grid h-12 w-12 shrink-0 place-items-center rounded-full bg-raised hover:bg-line ${isActive ? 'text-ink' : 'text-mute'}`}>
            <House size={22} />
          </NavLink>
          <div className="min-w-0 flex-1"><SearchBar bare /></div>
        </div>
        <div className="flex justify-end">
          <NavLink to="/settings" aria-label="Settings" title="Settings"
            className={({ isActive }) => `grid h-10 w-10 place-items-center rounded-full bg-accent text-base font-extrabold text-bg ring-offset-2 ring-offset-black ${isActive ? 'ring-2 ring-ink' : ''}`}>
            {user[0]?.toUpperCase() || 'T'}
          </NavLink>
        </div>
      </header>
      {pathname === '/search' && <div className="md:hidden"><SearchBar /></div>}

      <div className="flex min-h-0 flex-1 gap-2 md:px-2 md:pb-2">
      <aside className="hidden md:flex w-72 lg:w-80 shrink-0 flex-col overflow-hidden rounded-xl bg-surface">
        <LibraryPanel ctx={ctx} />
      </aside>
      <main className={`min-w-0 flex-1 overflow-y-auto md:rounded-xl md:bg-surface ${pathname === '/your-library' ? 'flex flex-col md:px-0 md:pt-0' : 'px-4 md:px-8 pb-64 md:pb-10 pt-[max(1rem,env(safe-area-inset-top))] md:pt-4'}`}>
        <Routes>
          <Route path="/your-library" element={<LibraryPanel ctx={ctx} mobile />} />
          <Route path="/" element={<Home ctx={ctx} />} />
          <Route path="/search" element={<SearchPage ctx={ctx} />} />
          <Route path="/library" element={<MyLibrary ctx={ctx} />} />
          <Route path="/albums" element={<Albums ctx={ctx} />} />
          <Route path="/artists" element={<Artists ctx={ctx} />} />
          <Route path="/playlists" element={<Playlists ctx={ctx} />} />
          <Route path="/playlists/:id" element={<PlaylistDetail ctx={ctx} />} />
          <Route path="/artist/:name" element={<ArtistPage ctx={ctx} />} />
          <Route path="/album/:albumKey" element={<AlbumPage ctx={ctx} />} />
          <Route path="/smart/:kind" element={<SmartPage ctx={ctx} />} />
          <Route path="/stats" element={<StatsPage ctx={ctx} />} />
          <Route path="/favourites" element={<Favourites ctx={ctx} />} />
          <Route path="/recent" element={<Recent ctx={ctx} />} />
          <Route path="/settings" element={<SettingsPage ctx={ctx} />} />
        </Routes>
      </main>
      {showSide && (
        <aside className="hidden xl:flex w-80 2xl:w-96 shrink-0 flex-col overflow-hidden rounded-xl bg-surface">
          <NowPlayingPanel ctx={ctx} onClose={toggleSide} />
        </aside>
      )}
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
      {updateReady && (
        <div role="status" className="fixed z-50 top-3 inset-x-3 md:left-auto md:right-6 md:w-96 flex items-center justify-between gap-3 rounded-xl border border-accent bg-raised px-4 py-3 text-sm shadow-2xl">
          <span><b>A new version of TuneSpace is ready.</b></span>
          <span className="flex shrink-0 gap-1">
            <button onClick={() => window.location.reload()} className="rounded-full bg-accent px-3 py-1.5 font-bold text-bg">Restart</button>
            <button onClick={() => setUpdateReady(false)} aria-label="Later" className="px-2 text-mute hover:text-ink">✕</button>
          </span>
        </div>
      )}
      <SelectionBar ctx={ctx} />
      <ShortcutsHelp open={help} onClose={() => setHelp(false)} />
      <PlayerBar ctx={ctx} sideOpen={!!showSide} onToggleSide={toggleSide} />
      <BottomNav ctx={ctx} />
    </div>
  )
}
