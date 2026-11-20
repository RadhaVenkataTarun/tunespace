import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Link, useLocation } from 'react-router-dom'
import { Plus, Search, X, Pin, Library, Clock, ArrowUpDown, Check, ChartColumn } from 'lucide-react'
import { getAuth } from '../api'
import { albumGroups, artistGroups } from '../data'
import Cover from './Cover'
import PlaylistCover from './PlaylistCover'
import CreateMenu from './CreateMenu'
import { useBackStep } from '../backstep'
import { DRAG_TYPE } from './SongList'

const SORTS = { recents: 'Recents', added: 'Recently added', name: 'Alphabetical' }
const SORT_KEY = 'tunespace_library_sort'

// "Your Library": Liked Songs and your playlists (or artists, or albums), like the library in Spotify.
// `mobile` draws the full phone screen version with its own header.
export default function LibraryPanel({ ctx, mobile = false }) {
  const { pathname, search } = useLocation()
  const user = getAuth()?.username || 'you'
  const [show, setShow] = useState(null) // null | 'playlists' | 'artists' | 'albums'
  const [finding, setFinding] = useState(false)
  const [q, setQ] = useState('')
  const [sort, setSort] = useState(() => { try { return SORTS[localStorage.getItem(SORT_KEY)] ? localStorage.getItem(SORT_KEY) : 'recents' } catch { return 'recents' } })
  const [sortOpen, setSortOpen] = useState(false)
  const [creating, setCreating] = useState(false)
  useBackStep(mobile && creating, () => setCreating(false))
  const [dropOn, setDropOn] = useState(null) // the playlist a dragged song is held over
  const createBtn = useRef(null)
  useEffect(() => { if (!finding) setQ('') }, [finding])

  const byId = new Map(ctx.songs.map((s) => [s.id, s]))
  const recentRank = new Map(ctx.recent.map((s, n) => [s.id, n])) // 0 = played last
  const liked = ctx.songs.filter((s) => ctx.favs.has(s.id))
  const listed = (ids) => ids.map((id) => byId.get(id)).filter(Boolean)
  const lastPlayed = (list) => Math.min(...list.map((s) => recentRank.get(s.id) ?? Infinity), Infinity)
  const ordered = (items) => {
    const out = [...items]
    if (sort === 'name') return out.sort((a, b) => a.title.localeCompare(b.title, undefined, { sensitivity: 'base' }))
    if (sort === 'added') return out.sort((a, b) => b.order - a.order)
    return out.sort((a, b) => a.played - b.played || b.order - a.order)
  }

  const playlists = ctx.playlists.map((p) => {
    const list = listed(p.song_ids)
    return { key: `p${p.id}`, to: `/playlists/${p.id}`, title: p.name, sub: `Playlist • ${user}`, songs: list, custom: p.cover_url, order: p.id, played: lastPlayed(list), playlist: p }
  })
  const artists = artistGroups(ctx.songs).map(({ name, list }) => (
    { key: `a${name}`, to: `/artist/${encodeURIComponent(name)}`, title: name, sub: 'Artist', songs: list, round: true, order: Math.max(...list.map((s) => s.id)), played: lastPlayed(list) }
  ))
  const albums = albumGroups(ctx.songs).map(({ key, name, list, artist }) => (
    { key: `l${key}`, to: `/album/${encodeURIComponent(key)}`, title: name, sub: `Album • ${artist}`, songs: list, single: true, order: Math.max(...list.map((s) => s.id)), played: lastPlayed(list) }
  ))
  const pinned = [
    { key: 'liked', to: '/favourites', title: 'Liked Songs', sub: `Playlist • ${user}`, liked: true, pin: true },
    { key: 'all', to: '/library', title: 'All songs', sub: `${ctx.songs.length} songs`, icon: Library, pin: true },
    { key: 'recent', to: '/recent', title: 'Recently played', sub: 'Your history', icon: Clock, pin: true },
    { key: 'stats', to: '/stats', title: 'Your stats', sub: 'Listening time, top songs and singers', icon: ChartColumn, pin: true },
  ]
  let items = show === 'artists' ? ordered(artists) : show === 'albums' ? ordered(albums) : [...(show ? [] : pinned), ...ordered(playlists)]
  if (show === 'playlists') items = [pinned[0], ...items]
  const needle = q.trim().toLowerCase()
  if (needle) items = items.filter((x) => x.title.toLowerCase().includes(needle))

  // Dropping dragged songs: onto a playlist adds them, onto Liked Songs likes them.
  const accepts = (x) => !!(x.playlist || x.liked)
  const dropped = async (x, e) => {
    e.preventDefault(); setDropOn(null)
    let ids = []
    try { ids = JSON.parse(e.dataTransfer.getData(DRAG_TYPE) || '[]') } catch {}
    if (!ids.length) return
    if (x.liked) {
      const add = ids.filter((id) => !ctx.favs.has(id))
      add.forEach((id) => ctx.toggleFav(id))
      return ctx.say?.(add.length ? `Added ${add.length} song${add.length === 1 ? '' : 's'} to Liked Songs` : 'Already in Liked Songs')
    }
    const add = ids.filter((id) => !x.playlist.song_ids.includes(id))
    for (const id of add) await ctx.addToPlaylist(x.playlist.id, id)
    ctx.say?.(add.length ? `Added ${add.length} song${add.length === 1 ? '' : 's'} to “${x.title}”` : `Already in “${x.title}”`)
  }
  const here = (to) => (to.includes('?') ? `${pathname}${search}` === to : pathname === to)
  const chip = (id, label) => (
    <button key={id} onClick={() => setShow(show === id ? null : id)} aria-pressed={show === id}
      className={`shrink-0 rounded-full px-4 py-1.5 text-sm font-semibold transition-colors ${show === id ? 'bg-ink text-bg' : 'bg-raised hover:bg-line'}`}>{label}</button>
  )
  const picture = (x) => {
    const size = mobile ? 'h-16 w-16' : 'h-12 w-12'
    if (x.liked) return <PlaylistCover liked className={size} />
    if (x.icon) { const I = x.icon; return <span className={`grid shrink-0 place-items-center rounded-md bg-raised text-accent ${size}`}><I size={mobile ? 26 : 22} /></span> }
    if (x.round) return <Cover round hue={x.songs[0]?.hue} src={x.songs.find((s) => s.cover)?.cover} className={size} />
    if (x.single) return <Cover hue={x.songs[0]?.hue} src={x.songs.find((s) => s.cover)?.cover} className={`rounded-md! ${size}`} />
    return <PlaylistCover songs={x.songs} custom={x.custom} className={size} />
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {/* header */}
      {mobile ? (
        <div className="flex items-center gap-3 px-4 pb-3 pt-[max(1rem,env(safe-area-inset-top))]">
          <Link to="/settings" aria-label="Settings" className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-accent text-lg font-extrabold text-bg">{user[0]?.toUpperCase()}</Link>
          <h1 className="flex-1 text-3xl font-extrabold tracking-tight">Your Library</h1>
          <button onClick={() => setFinding(!finding)} aria-label="Search your library" className="p-2"><Search size={26} /></button>
          <button onClick={() => setCreating(true)} aria-label="Create" className="p-2"><Plus size={30} /></button>
        </div>
      ) : (
        <div className="flex items-center justify-between gap-2 px-4 pb-2 pt-4">
          <h2 className="text-lg font-bold">Your Library</h2>
          <div className="relative">
            <button ref={createBtn} onClick={() => setCreating(!creating)} aria-expanded={creating}
              className="flex items-center gap-1.5 rounded-full bg-raised px-4 py-2 text-sm font-bold hover:bg-line"><Plus size={18} /> Create</button>
            {creating && (
              <div className="absolute right-0 top-full z-40 mt-2 w-72 rounded-xl border border-line bg-raised p-1 shadow-2xl">
                <CreateMenu ctx={ctx} onDone={() => setCreating(false)} />
              </div>
            )}
          </div>
        </div>
      )}

      {/* filters */}
      <div className={`flex gap-2 overflow-x-auto pb-2 ${mobile ? 'px-4' : 'px-4'}`}>
        {show && <button onClick={() => setShow(null)} aria-label="Show everything" className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-raised hover:bg-line"><X size={16} /></button>}
        {chip('playlists', 'Playlists')}{chip('artists', 'Artists')}{chip('albums', 'Albums')}
      </div>

      {/* find + sort */}
      <div className={`flex items-center gap-2 ${mobile ? 'border-t border-line px-4 pt-3' : 'px-4'} pb-1`}>
        {mobile ? null : (
          <button onClick={() => setFinding(!finding)} aria-label="Search your library" className="rounded-full p-2 text-mute hover:bg-raised hover:text-ink"><Search size={18} /></button>
        )}
        {finding ? (
          <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search in Your Library" aria-label="Search in Your Library"
            className="min-w-0 flex-1 rounded-md bg-raised px-3 py-1.5 text-sm outline-none" />
        ) : <span className="flex-1" />}
        <div className="relative">
          <button onClick={() => setSortOpen(!sortOpen)} aria-expanded={sortOpen} className={`flex items-center gap-2 py-1.5 text-sm font-semibold ${mobile ? '' : 'text-mute hover:text-ink'}`}>
            {mobile && <ArrowUpDown size={16} />} {SORTS[sort]} {!mobile && <ArrowUpDown size={14} />}
          </button>
          {sortOpen && (
            <div className="absolute right-0 top-full z-40 mt-1 w-48 rounded-lg border border-line bg-raised p-1 shadow-2xl">
              <p className="px-3 py-2 text-xs text-mute">Sort by</p>
              {Object.entries(SORTS).map(([k, label]) => (
                <button key={k} onClick={() => { setSort(k); setSortOpen(false); try { localStorage.setItem(SORT_KEY, k) } catch {} }}
                  className={`flex w-full items-center justify-between rounded-md px-3 py-2 text-left text-sm hover:bg-line ${sort === k ? 'text-accent' : ''}`}>
                  {label} {sort === k && <Check size={16} />}
                </button>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* the list */}
      <ul className={`min-h-0 flex-1 overflow-y-auto ${mobile ? 'px-2 pb-48' : 'px-2 pb-3'}`}>
        {items.map((x) => (
          <li key={x.key}>
            <Link to={x.to}
              onDragOver={accepts(x) ? (e) => { if (e.dataTransfer.types.includes(DRAG_TYPE)) { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; setDropOn(x.key) } } : undefined}
              onDragLeave={accepts(x) ? () => setDropOn((k) => (k === x.key ? null : k)) : undefined}
              onDrop={accepts(x) ? (e) => dropped(x, e) : undefined}
              className={`flex items-center gap-3 rounded-lg p-2 transition-colors hover:bg-raised ${here(x.to) ? 'bg-raised' : ''} ${dropOn === x.key ? 'bg-accent/20 ring-2 ring-accent' : ''}`}>
              {picture(x)}
              <span className="min-w-0">
                <span className={`block truncate ${mobile ? 'text-lg' : ''} font-semibold ${here(x.to) ? 'text-accent' : ''}`}>{x.title}</span>
                <span className={`flex items-center gap-1 truncate ${mobile ? 'text-base' : 'text-sm'} text-mute`}>
                  {x.pin && <Pin size={14} className="shrink-0 rotate-45 text-accent" fill="currentColor" />}{x.sub}
                </span>
              </span>
            </Link>
          </li>
        ))}
        {!items.length && <li className="px-3 py-6 text-sm text-mute">{needle ? `Nothing in your library matches “${q}”.` : 'Nothing here yet. Use Create to make a playlist.'}</li>}
      </ul>

      {/* phone: Create opens as a panel from the bottom */}
      {mobile && creating && createPortal(
        <div className="fixed inset-0 z-50 flex flex-col justify-end bg-black/60" onPointerDown={(e) => { if (e.target === e.currentTarget) setCreating(false) }}>
          <div className="rounded-t-2xl bg-raised px-2 pt-2 pb-[calc(1rem+env(safe-area-inset-bottom))]">
            <div className="mx-auto mb-2 h-1 w-10 rounded-full bg-line" />
            <CreateMenu ctx={ctx} onDone={() => setCreating(false)} />
          </div>
        </div>,
        document.body,
      )}
    </div>
  )
}
