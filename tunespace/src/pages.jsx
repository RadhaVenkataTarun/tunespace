import { useEffect, useMemo, useState } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { Search, Play, Heart, HardDrive, Plus, Pencil, Trash2, LogOut, ListEnd, ArrowUpDown, Check, ArrowDownCircle, Shuffle, ImagePlus, X, Repeat2, History, Sparkles } from 'lucide-react'
import { albumGroups, artistGroups } from './data'
import { searchLibrary } from './search'
import { api, getAuth, saveAuth, API_ORIGIN } from './api'
import { readLog, clearLog, CROSSFADE_KEY, GAP_KEY, canFadeVolume, PLAYMODE_KEY, KEEPALIVE_KEY, isAndroid, eqSettings, saveEq, eqRunning } from './player'
import { supported as phoneCacheWorks, cacheSettings, saveCacheSettings, cacheUsage, clearCache, removeOld, SIZE_CHOICES, DAY_CHOICES } from './songCache'
import AddSongs from './components/AddSongs'
import Cover from './components/Cover'
import SongList from './components/SongList'
import InstallApp from './components/InstallApp'
import { useGlowOnce } from './components/SearchBar'
import PlaylistCover from './components/PlaylistCover'
import { SHORTCUTS } from './components/Shortcuts'
import { SMART, useSmart } from './smart'
import { buildLabel, loadLatest } from './version'

const Title = ({ children, sub }) => (
  <header className="mb-6">
    <h1 className="text-3xl md:text-4xl font-extrabold tracking-tight">{children}</h1>
    {sub && <p className="mt-1 text-mute">{sub}</p>}
  </header>
)
const H2 = ({ children }) => <h2 className="mt-10 mb-3 text-xl font-bold">{children}</h2>
const Empty = ({ children }) => <p className="rounded-xl border border-dashed border-line p-8 text-center text-mute">{children}</p>

// A tile with a picture. `to` opens a page (the round button plays it); without `to`, the whole tile plays.
function Card({ hue, cover, art, title, sub, onClick, onPlay, to, round }) {
  const nav = useNavigate()
  const open = to ? () => nav(to) : onClick
  const playIt = onPlay || onClick
  return (
    <div className="group w-full rounded-xl bg-surface p-3 text-left transition-colors hover:bg-raised">
      <div className="relative">
        <button onClick={open} aria-label={to ? `Open ${title}` : `Play ${title}`} className="block w-full">
          {art || <Cover hue={hue} src={cover} round={round} className="w-full aspect-square" />}
        </button>
        {playIt && (
          <button onClick={playIt} aria-label={`Play ${title}`} title="Play"
            className="absolute right-2 bottom-2 grid h-10 w-10 place-items-center rounded-full bg-accent text-bg opacity-0 shadow-lg translate-y-1 transition group-hover:opacity-100 group-hover:translate-y-0 focus-visible:opacity-100">
            <Play size={18} fill="currentColor" className="ml-0.5" />
          </button>
        )}
      </div>
      <button onClick={open} className="block w-full text-left">
        <p className="mt-3 truncate font-bold">{title}</p>
        <p className="truncate text-sm text-mute">{sub}</p>
      </button>
    </div>
  )
}
// Library sorting. "Date added" uses the order songs were uploaded in.
const byText = (k) => (a, b) => a[k].localeCompare(b[k], undefined, { sensitivity: 'base', numeric: true }) || a.id - b.id
const SORTS = {
  newest: { label: 'Recently added', fn: (a, b) => b.id - a.id },
  oldest: { label: 'Oldest first', fn: (a, b) => a.id - b.id },
  title: { label: 'Title (A–Z)', fn: byText('title') },
  artist: { label: 'Artist (A–Z)', fn: byText('artist') },
  album: { label: 'Album (A–Z)', fn: byText('album') },
  plays: { label: 'Most played', fn: (a, b) => (b.plays || 0) - (a.plays || 0) || b.id - a.id },
}
const SORT_KEY = 'tunespace_sort'
const recentlyAdded = (songs, n) => [...songs].sort(SORTS.newest.fn).slice(0, n)
const mostPlayed = (songs, n) => songs.filter((s) => s.plays > 0).sort(SORTS.plays.fn).slice(0, n)

// "Download" for a whole list: keeps it on this phone, and songs added to it later download automatically.
function DownloadListButton({ ctx, listKey, list }) {
  if (!ctx.download || !list.length) return null
  const on = ctx.isListDownloaded(listKey)
  const have = list.filter((s) => ctx.pinned.has(s.id)).length
  if (on) {
    return (
      <button onClick={() => window.confirm('Remove these downloads from this phone? (Songs also downloaded in another list stay.)') && ctx.removeListDownload(listKey)}
        className="inline-flex items-center gap-2 rounded-full border border-accent px-4 py-2.5 font-semibold text-accent">
        <ArrowDownCircle size={16} /> Downloaded{have < list.length ? ` ${have}/${list.length}` : ''}
      </button>
    )
  }
  return (
    <button onClick={() => ctx.downloadList(listKey)} disabled={!ctx.online} title={ctx.online ? 'Keep these songs on this phone' : 'Needs internet'}
      className="inline-flex items-center gap-2 rounded-full border border-line px-4 py-2.5 font-semibold disabled:opacity-50">
      <ArrowDownCircle size={16} /> Download
    </button>
  )
}

const Grid = ({ children }) => <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-3">{children}</div>

// Liked Songs and your playlists as tiles (the ones you played last first), like the top of Spotify's home page.
function PlaylistTiles({ ctx }) {
  const nav = useNavigate()
  const byId = new Map(ctx.songs.map((s) => [s.id, s]))
  const rank = new Map(ctx.recent.map((s, n) => [s.id, n]))
  const lists = ctx.playlists.map((p) => {
    const list = p.song_ids.map((id) => byId.get(id)).filter(Boolean)
    return { p, list, played: Math.min(...list.map((s) => rank.get(s.id) ?? Infinity), Infinity) }
  }).sort((a, b) => a.played - b.played || b.p.id - a.p.id)
  const liked = ctx.songs.filter((s) => ctx.favs.has(s.id))
  const tile = 'flex items-center gap-3 overflow-hidden rounded-md bg-raised/70 pr-3 text-left transition-colors hover:bg-line'
  if (!lists.length && !liked.length) return <Empty>Your playlists show here. Use Create to make one.</Empty>
  return (
    <div className="grid grid-cols-2 gap-2 lg:grid-cols-3 2xl:grid-cols-4">
      <button onClick={() => nav('/favourites')} className={tile}>
        <PlaylistCover liked className="h-14 w-14 rounded-none! md:h-16 md:w-16" />
        <span className="line-clamp-2 text-sm font-bold md:text-base">Liked Songs</span>
      </button>
      {lists.slice(0, 7).map(({ p, list }) => (
        <button key={p.id} onClick={() => nav(`/playlists/${p.id}`)} className={tile}>
          <PlaylistCover songs={list} custom={p.cover_url} className="h-14 w-14 rounded-none! md:h-16 md:w-16" />
          <span className="line-clamp-2 text-sm font-bold md:text-base">{p.name}</span>
        </button>
      ))}
    </div>
  )
}

const SMART_ICON = { 'on-repeat': Repeat2, forgotten: History, 'never-played': Sparkles }
const smartArt = (kind, className) => {
  const I = SMART_ICON[kind]
  return <div className={`grid place-items-center rounded-lg bg-gradient-to-br from-accent/80 to-accent/20 text-bg ${className}`}><I className="h-2/5 w-2/5" /></div>
}

function MadeForYou({ ctx }) {
  const lists = useSmart(ctx.online)
  if (!lists) return null
  const byId = new Map(ctx.songs.map((s) => [s.id, s]))
  return (
    <>
      <H2>Made for you</H2>
      <Grid>
        {Object.entries(SMART).map(([kind, m]) => {
          const list = (lists[m.key] || []).map((id) => byId.get(id)).filter(Boolean)
          return <Card key={kind} title={m.title} sub={`${list.length} songs`} to={`/smart/${kind}`} art={smartArt(kind, 'w-full aspect-square')}
            onPlay={list.length ? () => ctx.play(list[0], list) : null} />
        })}
      </Grid>
    </>
  )
}

export function SmartPage({ ctx }) {
  const { kind } = useParams()
  const m = SMART[kind]
  const lists = useSmart(ctx.online)
  if (!m) return (<><Title>Not found</Title><Link to="/" className="font-semibold text-accent">Home</Link></>)
  const byId = new Map(ctx.songs.map((s) => [s.id, s]))
  const list = (lists?.[m.key] || []).map((id) => byId.get(id)).filter(Boolean)
  return (
    <>
      <CollectionHeader ctx={ctx} kind="Made for you" title={m.title} sub={`${m.sub} · ${list.length} songs`} list={list}
        art={smartArt(kind, 'h-40 w-40 shrink-0 shadow-xl md:h-48 md:w-48')} />
      {list.length ? <SongList list={list} ctx={ctx} showPlays={kind !== 'never-played'} /> : <Empty>{lists ? m.empty : 'Connect to the internet to work this out.'}</Empty>}
    </>
  )
}

// The playlists and albums of the songs you played most recently.
function JumpBackIn({ ctx }) {
  const albums = albumGroups(ctx.songs)
  const albumOf = new Map(albums.flatMap((g) => g.list.map((s) => [s.id, g])))
  const seen = new Set()
  const items = []
  for (const s of ctx.recent) {
    for (const p of ctx.playlists.filter((x) => x.song_ids.includes(s.id))) {
      if (!seen.has(`p${p.id}`)) { seen.add(`p${p.id}`); items.push({ kind: 'Playlist', p }) }
    }
    const g = albumOf.get(s.id)
    if (g && g.list.length > 1 && !seen.has(`a${g.key}`)) { seen.add(`a${g.key}`); items.push({ kind: 'Album', g }) }
    if (items.length >= 8) break
  }
  if (!items.length) return null
  return (
    <>
      <H2>Jump back in</H2>
      <Grid>
        {items.slice(0, 8).map((x) => {
          if (x.kind === 'Playlist') {
            const list = songsOf(ctx, x.p)
            return <Card key={`p${x.p.id}`} title={x.p.name} sub={`Playlist · ${list.length} songs`} to={`/playlists/${x.p.id}`}
              art={<PlaylistCover songs={list} custom={x.p.cover_url} className="w-full aspect-square rounded-lg!" />} onPlay={list.length ? () => ctx.play(list[0], list) : null} />
          }
          return <Card key={`a${x.g.key}`} hue={x.g.list[0].hue} cover={x.g.cover} title={x.g.name} sub={`Album · ${x.g.artist}`} to={`/album/${encodeURIComponent(x.g.key)}`} onPlay={() => ctx.play(x.g.list[0], x.g.list)} />
        })}
      </Grid>
    </>
  )
}

export function Home({ ctx }) {
  const { songs } = ctx
  const h = new Date().getHours()
  const hello = h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening'
  return (
    <>
      <Title>{hello}</Title>
      <AddSongs ctx={ctx} />
      <H2>Your playlists</H2>
      <PlaylistTiles ctx={ctx} />
      <JumpBackIn ctx={ctx} />
      <MadeForYou ctx={ctx} />
      <H2>Recently added</H2>
      <SongList list={recentlyAdded(songs, 5)} ctx={ctx} />
      <H2>Most played</H2>
      {mostPlayed(songs, 5).length
        ? <SongList list={mostPlayed(songs, 5)} ctx={ctx} showPlays />
        : <Empty>Songs you listen to for at least 30 seconds are counted here.</Empty>}
    </>
  )
}

export function MyLibrary({ ctx }) {
  const { songs } = ctx
  const [q, setQ] = useState('')
  const [genre, setGenre] = useState('All')
  const [sort, setSort] = useState(() => { try { return SORTS[localStorage.getItem(SORT_KEY)] ? localStorage.getItem(SORT_KEY) : 'newest' } catch { return 'newest' } })
  const changeSort = (v) => { setSort(v); try { localStorage.setItem(SORT_KEY, v) } catch {} }
  const genres = ['All', ...new Set(songs.map((s) => s.genre))]
  const glow = useGlowOnce()
  const [phoneOnly, setPhoneOnly] = useState(false)
  const onPhone = phoneOnly || ctx.online === false
  const searching = q.trim() !== ''
  const matched = searching ? searchLibrary(songs, q).songs : [...songs].sort(SORTS[sort].fn)
  const list = matched.filter((s) => (genre === 'All' || s.genre === genre) && (!onPhone || ctx.kept?.has(s.id)))
  return (
    <>
      <Title sub={`${songs.length} songs`}>My Library</Title>
      <AddSongs ctx={ctx} />
      <div className="md:hidden flex gap-2 mb-4">
        {[['/albums', 'Albums'], ['/artists', 'Artists'], ['/recent', 'Recently played']].map(([to, l]) => (
          <Link key={to} to={to} className="rounded-full border border-line px-3 py-1.5 text-sm font-semibold">{l}</Link>
        ))}
      </div>
      <label onFocus={glow.onFocus} className={`${glow.glowClass} flex items-center gap-2 rounded-full px-4 py-2.5 mb-4 max-w-md`}>
        <Search size={18} className="text-mute" />
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search songs, artists, albums" className="w-full bg-transparent outline-none placeholder:text-mute" />
      </label>
      <label className="mb-4 flex flex-wrap items-center gap-2 text-sm">
        <span className="text-mute">Sort by</span>
        <select value={sort} onChange={(e) => changeSort(e.target.value)} disabled={searching} className="rounded-lg bg-raised px-3 py-2 font-semibold disabled:opacity-50">
          {Object.entries(SORTS).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
        </select>
        {searching && <span className="text-mute">(best matches first while searching)</span>}
      </label>
      {ctx.kept && (
        <label className="mb-4 flex items-center gap-2 text-sm">
          <input type="checkbox" checked={onPhone} disabled={ctx.online === false} onChange={(e) => setPhoneOnly(e.target.checked)} className="h-4 w-4 accent-accent" />
          <span>Only songs on this phone ({ctx.kept.size}){ctx.online === false && <span className="text-mute"> · you are offline</span>}</span>
        </label>
      )}
      <div className="flex gap-2 mb-4 overflow-x-auto">
        {genres.map((g) => (
          <button key={g} onClick={() => setGenre(g)} className={`rounded-full px-4 py-1.5 text-sm font-semibold whitespace-nowrap ${genre === g ? 'bg-accent text-bg' : 'bg-raised text-ink'}`}>{g}</button>
        ))}
      </div>
      {list.length ? <SongList list={list} ctx={ctx} showPlays={sort === 'plays' && !searching} /> : <Empty>No songs match “{q}”. Try a different word or clear the genre filter.</Empty>}
    </>
  )
}

export function SearchPage({ ctx }) {
  const [params] = useSearchParams()
  const q = params.get('q') ?? ''
  const res = useMemo(() => searchLibrary(ctx.songs, q), [ctx.songs, q])
  if (!q.trim()) return <Empty>Search for a song, movie, singer or genre. Spelling mistakes and single words are fine.</Empty>
  if (!res.songs.length && !res.albums.length && !res.artists.length) return <Empty>No results for “{q}”. Try fewer letters or a different word.</Empty>
  const cover = (list) => list.find((s) => s.cover)?.cover
  return (
    <>
      {res.songs.length > 0 && (<><H2>Songs</H2><SongList list={res.songs.slice(0, 25)} ctx={ctx} /></>)}
      {res.albums.length > 0 && (
        <>
          <H2>Movies and albums</H2>
          <Grid>{res.albums.map((a) => <Card key={a.name} hue={a.list[0].hue} cover={cover(a.list)} title={a.name} sub={`${a.list.length} songs`} onClick={() => ctx.play(a.list[0], a.list)} />)}</Grid>
        </>
      )}
      {res.artists.length > 0 && (
        <>
          <H2>Singers and artists</H2>
          <Grid>{res.artists.map((a) => <Card key={a.name} round hue={a.list[0].hue} cover={cover(a.list)} title={a.name} sub={`${a.list.length} songs`} onClick={() => ctx.play(a.list[0], a.list)} />)}</Grid>
        </>
      )}
    </>
  )
}

// Header of an artist or album page: big picture, name, and Play / Shuffle / Add to queue / Download.
function CollectionHeader({ ctx, kind, title, sub, art, list }) {
  return (
    <div className="mb-6 flex flex-col gap-5 sm:flex-row sm:items-end">
      {art}
      <div className="min-w-0">
        <p className="text-sm font-semibold text-mute">{kind}</p>
        <h1 className="break-words text-3xl font-extrabold tracking-tight md:text-5xl">{title}</h1>
        <p className="mt-1 text-mute">{sub}</p>
        <div className="mt-4 flex flex-wrap gap-2">
          <button disabled={!list.length} onClick={() => ctx.play(list[0], list)} className={`${pill} disabled:opacity-50`}><Play size={18} fill="currentColor" /> Play</button>
          <button disabled={!list.length} onClick={() => ctx.shufflePlay(list)} className="inline-flex items-center gap-2 rounded-full border border-line px-4 py-2.5 font-semibold disabled:opacity-50"><Shuffle size={16} /> Shuffle</button>
          <button disabled={!list.length} onClick={() => ctx.addToQueue(list)} className="inline-flex items-center gap-2 rounded-full border border-line px-4 py-2.5 font-semibold disabled:opacity-50"><ListEnd size={16} /> Add to queue</button>
          {ctx.download && <button disabled={!list.length || !ctx.online} onClick={() => ctx.download(list)} className="inline-flex items-center gap-2 rounded-full border border-line px-4 py-2.5 font-semibold disabled:opacity-50"><ArrowDownCircle size={16} /> Download</button>}
        </div>
      </div>
    </div>
  )
}
const minutes = (list) => { const m = Math.round(list.reduce((n, s) => n + (s.dur || 0), 0) / 60); return m >= 60 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${m} min` }

export function ArtistPage({ ctx }) {
  const { name } = useParams()
  const wanted = decodeURIComponent(name || '').toLowerCase()
  const artist = artistGroups(ctx.songs).find((a) => a.name.toLowerCase() === wanted)
  if (!artist) return (<><Title>Artist not found</Title><Link to="/artists" className="font-semibold text-accent">All artists</Link></>)
  const list = [...artist.list].sort((a, b) => (b.plays || 0) - (a.plays || 0) || a.title.localeCompare(b.title))
  const albums = albumGroups(ctx.songs).filter((g) => g.list.some((s) => artist.list.includes(s)))
  return (
    <>
      <CollectionHeader ctx={ctx} kind="Artist" title={artist.name} list={list}
        sub={`${list.length} songs · ${albums.length} album${albums.length === 1 ? '' : 's'} · ${minutes(list)}`}
        art={<Cover round hue={list[0].hue} src={list.find((s) => s.cover)?.cover} className="h-40 w-40 shrink-0 shadow-xl md:h-48 md:w-48" />} />
      <H2>Songs</H2>
      <SongList list={list} ctx={ctx} showPlays />
      {albums.length > 0 && (
        <>
          <H2>Albums</H2>
          <Grid>
            {albums.map((g) => <Card key={g.key} hue={g.list[0].hue} cover={g.cover} title={g.name} sub={`${g.list.length} songs`} to={`/album/${encodeURIComponent(g.key)}`} onPlay={() => ctx.play(g.list[0], g.list)} />)}
          </Grid>
        </>
      )}
    </>
  )
}

export function AlbumPage({ ctx }) {
  const { albumKey } = useParams()
  const key = decodeURIComponent(albumKey || '')
  const album = albumGroups(ctx.songs).find((g) => g.key === key)
  if (!album) return (<><Title>Album not found</Title><Link to="/albums" className="font-semibold text-accent">All albums</Link></>)
  const list = [...album.list].sort((a, b) => a.id - b.id)
  const singers = artistGroups(list).map((a) => a.name)
  return (
    <>
      <CollectionHeader ctx={ctx} kind="Album" title={album.name} list={list}
        sub={`${list.length} songs · ${minutes(list)}`}
        art={<Cover hue={list[0].hue} src={album.cover} className="h-40 w-40 shrink-0 shadow-xl md:h-48 md:w-48" />} />
      <p className="-mt-3 mb-4 flex flex-wrap gap-x-1 text-sm">
        {singers.map((n, i) => <span key={n}><Link to={`/artist/${encodeURIComponent(n)}`} className="font-semibold hover:underline">{n}</Link>{i < singers.length - 1 ? ',' : ''}</span>)}
      </p>
      <SongList list={list} ctx={ctx} />
    </>
  )
}

const hm = (sec) => { const m = Math.round(sec / 60); return m >= 60 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${m} min` }
const PERIOD_NAMES = { week: 'This week', month: 'This month', year: 'This year', all: 'All time' }

export function StatsPage({ ctx }) {
  const [period, setPeriod] = useState('month')
  const [st, setSt] = useState(null)
  const [err, setErr] = useState('')
  useEffect(() => {
    setErr('')
    api.get(`/stats?period=${period}&tz=${-new Date().getTimezoneOffset()}`).then(setSt).catch((e) => setErr(e.message))
  }, [period, ctx.online])
  const byId = new Map(ctx.songs.map((s) => [s.id, s]))
  const top = (st?.top_songs || []).map((x) => ({ ...byId.get(x.id), plays: x.plays })).filter((s) => s.id)
  const peak = Math.max(1, ...(st?.timeline || []).map((d) => d.seconds))
  const label = (l) => (l.length === 10 ? new Date(`${l}T12:00`).toLocaleDateString(undefined, period === 'week' ? { weekday: 'short' } : { day: 'numeric' })
    : new Date(`${l}-15T12:00`).toLocaleDateString(undefined, { month: 'short' }))
  const box = 'rounded-xl bg-raised p-4'
  return (
    <>
      <Title sub="From every song you listened to for 30 seconds or more">Your stats</Title>
      <div className="mb-5 flex flex-wrap gap-2">
        {Object.entries(PERIOD_NAMES).map(([k, n]) => (
          <button key={k} onClick={() => setPeriod(k)} aria-pressed={period === k}
            className={`rounded-full px-4 py-1.5 text-sm font-semibold ${period === k ? 'bg-ink text-bg' : 'bg-raised hover:bg-line'}`}>{n}</button>
        ))}
      </div>
      {err && <Empty>{ctx.online === false ? 'Stats need an internet connection.' : `Could not load your stats: ${err}`}</Empty>}
      {st && !err && (
        <>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            {[['Listening time', hm(st.seconds)], ['Plays', st.plays], ['Songs', st.songs], ['Singers', st.singers]].map(([k, v]) => (
              <div key={k} className={box}><p className="text-sm text-mute">{k}</p><p className="mt-1 text-2xl font-extrabold tabular-nums">{v}</p></div>
            ))}
          </div>
          {!st.plays ? (
            <Empty>No listening in this period yet.{st.history_since ? '' : ' Your history started with this update: play some songs and come back.'}</Empty>
          ) : (
            <>
              <H2>{period === 'week' || period === 'month' ? 'Listening per day' : 'Listening per month'}</H2>
              <div className={`${box} overflow-x-auto`}>
                <div className="flex h-40 min-w-[18rem] items-end gap-1">
                  {st.timeline.map((d) => (
                    <div key={d.label} className="flex h-full min-w-0 flex-1 flex-col items-center justify-end gap-1" title={`${d.label}: ${hm(d.seconds)}`}>
                      <div className="w-full rounded-t bg-accent" style={{ height: `${(d.seconds / peak) * 100}%`, minHeight: d.seconds ? 3 : 0 }} />
                      {(st.timeline.length <= 12 || st.timeline.indexOf(d) % 5 === 0) && <span className="text-[10px] text-mute">{label(d.label)}</span>}
                    </div>
                  ))}
                </div>
              </div>
              <div className="mt-2 grid gap-6 lg:grid-cols-2">
                <div>
                  <H2>Top songs</H2>
                  <SongList list={top} ctx={ctx} showPlays />
                </div>
                <div>
                  <H2>Top singers</H2>
                  <ol className="space-y-1">
                    {st.top_singers.map((a, i) => (
                      <li key={a.name}><Link to={`/artist/${encodeURIComponent(a.name)}`} className="flex items-center justify-between gap-3 rounded-lg p-2 hover:bg-raised">
                        <span className="min-w-0 truncate"><span className="mr-3 inline-block w-5 text-right text-mute tabular-nums">{i + 1}</span><span className="font-semibold">{a.name}</span></span>
                        <span className="shrink-0 text-sm text-mute tabular-nums">{a.plays} plays</span>
                      </Link></li>
                    ))}
                  </ol>
                  <H2>Top albums</H2>
                  <ol className="space-y-1">
                    {st.top_albums.map((a, i) => {
                      const s = byId.get(a.song_id)
                      return (
                        <li key={a.name} className="flex items-center justify-between gap-3 rounded-lg p-2">
                          <span className="flex min-w-0 items-center gap-3"><span className="w-5 shrink-0 text-right text-mute tabular-nums">{i + 1}</span>
                            <Cover hue={s?.hue} src={s?.cover} className="h-10 w-10" /><span className="truncate font-semibold">{a.name}</span></span>
                          <span className="shrink-0 text-sm text-mute tabular-nums">{a.plays} plays</span>
                        </li>
                      )
                    })}
                  </ol>
                </div>
              </div>
            </>
          )}
        </>
      )}
    </>
  )
}

export function Albums({ ctx }) {
  const { songs } = ctx
  return (
    <>
      <Title sub="Grouped from your song details">Albums</Title>
      <Grid>
        {albumGroups(songs).map(({ key, name, list, cover, artist }) => (
          <Card key={key} hue={list[0].hue} cover={cover} title={name} sub={`${artist} · ${list.length} songs`} to={`/album/${encodeURIComponent(key)}`} onPlay={() => ctx.play(list[0], list)} />
        ))}
      </Grid>
    </>
  )
}

export function Artists({ ctx }) {
  const { songs } = ctx
  return (
    <>
      <Title>Artists</Title>
      <Grid>
        {artistGroups(songs).map(({ name, list }) => (
          <Card key={name} round hue={list[0].hue} cover={list.find((s) => s.cover)?.cover} title={name} sub={`${list.length} songs`} to={`/artist/${encodeURIComponent(name)}`} onPlay={() => ctx.play(list[0], list)} />
        ))}
      </Grid>
    </>
  )
}

const pill = 'inline-flex items-center gap-2 rounded-full bg-accent text-bg px-5 py-2.5 font-bold'
const nameInput = 'flex-1 min-w-0 rounded-full bg-raised px-4 py-2.5 outline-none focus:ring-2 focus:ring-accent'
const songsOf = (ctx, p) => p.song_ids.map((id) => ctx.songs.find((s) => s.id === id)).filter(Boolean)

function PlaylistCard({ p, ctx }) {
  const list = songsOf(ctx, p)
  return (
    <div className="group rounded-xl bg-surface p-3 hover:bg-raised transition-colors">
      <div className="relative">
        <Link to={`/playlists/${p.id}`} aria-label={`Open ${p.name}`}><Cover hue={list[0]?.hue ?? 260} src={list.find((s) => s.cover)?.cover} className="w-full aspect-square" /></Link>
        {list.length > 0 && (
          <button onClick={() => ctx.play(list[0], list)} title="Play all" aria-label={`Play ${p.name}`} className="absolute right-2 bottom-2 grid place-items-center w-10 h-10 rounded-full bg-accent text-bg opacity-0 translate-y-1 group-hover:opacity-100 group-hover:translate-y-0 focus-visible:opacity-100 transition">
            <Play size={18} fill="currentColor" className="ml-0.5" />
          </button>
        )}
      </div>
      <Link to={`/playlists/${p.id}`} className="block mt-3">
        <p className="truncate font-bold">{p.name}</p>
        <p className="truncate text-sm text-mute">{list.length} songs</p>
      </Link>
    </div>
  )
}

export function Playlists({ ctx }) {
  const [open, setOpen] = useState(false)
  const [name, setName] = useState('')
  const nav = useNavigate()
  const create = async (e) => {
    e.preventDefault()
    if (!name.trim()) return
    const p = await ctx.createPlaylist(name.trim())
    setName(''); setOpen(false)
    if (p) nav(`/playlists/${p.id}`)
  }
  return (
    <>
      <Title sub={`${ctx.playlists.length} playlists`}>Playlists</Title>
      {open ? (
        <form onSubmit={create} className="mb-6 flex max-w-md gap-2">
          <input autoFocus value={name} onChange={(e) => setName(e.target.value)} maxLength={100} placeholder="Playlist name" aria-label="Playlist name" className={nameInput} />
          <button className="rounded-full bg-accent text-bg px-5 font-bold">Create</button>
          <button type="button" onClick={() => setOpen(false)} className="px-3 text-mute hover:text-ink">Cancel</button>
        </form>
      ) : (
        <button onClick={() => setOpen(true)} className={`${pill} mb-6`}><Plus size={18} /> New playlist</button>
      )}
      {ctx.playlists.length ? (
        <Grid>{ctx.playlists.map((p) => <PlaylistCard key={p.id} p={p} ctx={ctx} />)}</Grid>
      ) : (
        <Empty>No playlists yet. Create one here, or use the <Plus size={14} className="inline -mt-1" /> button next to any song.</Empty>
      )}
    </>
  )
}

export function PlaylistDetail({ ctx }) {
  const { id } = useParams()
  const nav = useNavigate()
  const p = ctx.playlists.find((x) => x.id === Number(id))
  const [editing, setEditing] = useState(false)
  const [ordering, setOrdering] = useState(false)
  const [name, setName] = useState('')
  if (!p) return (<><Title>Playlist not found</Title><Link to="/playlists" className="font-semibold text-accent">Back to playlists</Link></>)
  const list = songsOf(ctx, p)
  const rename = (e) => { e.preventDefault(); if (name.trim()) ctx.renamePlaylist(p.id, name.trim()); setEditing(false) }
  const remove = async () => { if (window.confirm(`Delete the playlist "${p.name}"? Your songs are not deleted.`)) { await ctx.deletePlaylist(p.id); nav('/playlists') } }
  return (
    <>
      <div className="flex flex-col sm:flex-row sm:items-end gap-5 mb-6">
        <div className="group relative shrink-0">
          <PlaylistCover songs={list} custom={p.cover_url} className="w-40 h-40 md:w-48 md:h-48 shadow-xl rounded-lg!" />
          <label className="absolute inset-0 grid cursor-pointer place-items-center rounded-lg bg-black/55 text-sm font-semibold opacity-0 transition group-hover:opacity-100 focus-within:opacity-100">
            <span className="flex flex-col items-center gap-1"><ImagePlus size={28} /> Choose picture</span>
            <input type="file" accept="image/jpeg,image/png,image/webp" className="sr-only"
              onChange={(e) => { const f = e.target.files?.[0]; if (f) ctx.setPlaylistCover(p.id, f); e.target.value = '' }} />
          </label>
        </div>
        <div className="min-w-0">
          <p className="text-sm font-semibold text-mute">Playlist</p>
          {editing ? (
            <form onSubmit={rename} className="flex gap-2 mt-1">
              <input autoFocus value={name} onChange={(e) => setName(e.target.value)} maxLength={100} aria-label="Playlist name" className={nameInput} />
              <button className="rounded-full bg-accent text-bg px-4 font-bold">Save</button>
              <button type="button" onClick={() => setEditing(false)} className="px-2 text-mute">Cancel</button>
            </form>
          ) : (
            <h1 className="text-3xl md:text-5xl font-extrabold tracking-tight break-words">{p.name}</h1>
          )}
          <p className="mt-1 text-mute">{list.length} songs</p>
          {p.cover_url && <button onClick={() => ctx.removePlaylistCover(p.id)} className="mt-1 inline-flex items-center gap-1 text-sm text-mute hover:text-ink"><X size={14} /> Use the songs’ pictures instead</button>}
          <div className="mt-4 flex flex-wrap gap-2">
            <button disabled={!list.length} onClick={() => ctx.play(list[0], list)} className={`${pill} disabled:opacity-50`}><Play size={18} fill="currentColor" /> Play all</button>
            <button disabled={!list.length} onClick={() => ctx.addToQueue(list)} className="inline-flex items-center gap-2 rounded-full border border-line px-4 py-2.5 font-semibold disabled:opacity-50"><ListEnd size={16} /> Add to queue</button>
            <DownloadListButton ctx={ctx} listKey={`playlist:${p.id}`} list={list} />
            <button disabled={list.length < 2} onClick={() => setOrdering(!ordering)} aria-pressed={ordering} className={`inline-flex items-center gap-2 rounded-full border px-4 py-2.5 font-semibold disabled:opacity-50 ${ordering ? 'border-accent bg-accent text-bg' : 'border-line'}`}>
              {ordering ? <><Check size={16} /> Done</> : <><ArrowUpDown size={16} /> Reorder</>}
            </button>
            <button onClick={() => { setName(p.name); setEditing(true) }} className="inline-flex items-center gap-2 rounded-full border border-line px-4 py-2.5 font-semibold"><Pencil size={16} /> Rename</button>
            <button onClick={remove} className="inline-flex items-center gap-2 rounded-full border border-line px-4 py-2.5 font-semibold"><Trash2 size={16} /> Delete</button>
          </div>
        </div>
      </div>
      {ordering && list.length > 1 && <p className="mb-2 text-sm text-mute">Use the arrows to move songs. The new order is saved automatically.</p>}
      {list.length ? (
        <SongList list={list} ctx={ctx} onRemove={(s) => ctx.removeFromPlaylist(p.id, s.id)}
          onDragMove={(from, to) => ctx.movePlaylistSong(p.id, p.song_ids.indexOf(list[from].id), p.song_ids.indexOf(list[to].id))}
          reorder={ordering && list.length > 1 ? (from, to) => {
            // positions in the visible list match the playlist, unless a song in it was deleted meanwhile
            const ids = p.song_ids
            ctx.movePlaylistSong(p.id, ids.indexOf(list[from].id), ids.indexOf(list[to].id))
          } : null} />
      ) : <Empty>This playlist is empty. Use the <Plus size={14} className="inline -mt-1" /> button next to a song to add it.</Empty>}
    </>
  )
}

export function Favourites({ ctx }) {
  const { songs } = ctx
  const list = songs.filter((s) => ctx.favs.has(s.id))
  return (
    <>
      <Title sub={`${list.length} songs`}>Favourites</Title>
      {list.length > 0 && <div className="mb-4"><DownloadListButton ctx={ctx} listKey="favourites" list={list} /></div>}
      {list.length ? <SongList list={list} ctx={ctx} /> : (
        <Empty>No favourites yet. Tap the <Heart size={14} className="inline -mt-1" /> next to any song to add it here.</Empty>
      )}
    </>
  )
}

export function Recent({ ctx }) {
  const { songs } = ctx
  return (
    <>
      <Title>Recently Played</Title>
      {ctx.recent.length ? <SongList list={ctx.recent} ctx={ctx} /> : <Empty>Nothing played yet. Songs you play will show up here.</Empty>}
    </>
  )
}

const mb = (b) => (b / 1048576).toFixed(1)
const bytes = (b = 0) => (b >= 1073741824 ? `${(b / 1073741824).toFixed(2)} GB` : b >= 1048576 ? `${(b / 1048576).toFixed(1)} MB` : `${Math.round(b / 1024)} KB`)

export function SettingsPage({ ctx }) {
  const [info, setInfo] = useState(null)
  const [moving, setMoving] = useState(false)
  const [moveMsg, setMoveMsg] = useState('')
  const moveToCloud = async () => {
    setMoving(true); setMoveMsg('')
    try {
      const r = await api.post('/storage/move-to-cloud')
      const parts = [`Moved ${r.moved} song(s) to Backblaze.`]
      if (r.skipped_full) parts.push(`${r.skipped_full} left on this computer because the cloud quota is full.`)
      if (r.failed.length) parts.push(`Could not move: ${r.failed.map((f) => `${f.title} (${f.error})`).join('; ')}`)
      setMoveMsg(parts.join(' '))
      await ctx.refreshSongs()
      setInfo(await api.get('/storage'))
    } catch (e) { setMoveMsg(e.message) }
    setMoving(false)
  }
  const [measuring, setMeasuring] = useState(false)
  useEffect(() => { api.get('/storage').then(setInfo).catch(() => setInfo(false)) }, [ctx.songs.length])
  const measure = async () => { setMeasuring(true); try { setInfo(await api.get('/storage?fresh=true')) } catch {} setMeasuring(false) }
  const pct = info?.cloud_enabled ? Math.min(100, (info.cloud_bytes / info.cloud_quota_bytes) * 100) : 0
  const parts = info?.cloud_breakdown
  const row = (name, b, note) => (
    <li className="flex justify-between gap-3"><span>{name}{note && <span className="block text-xs">{note}</span>}</span><span className="tabular-nums text-ink">{bytes(b)}</span></li>
  )
  return (
    <>
      <Title>Settings</Title>
      <section className="max-w-xl rounded-xl bg-surface p-5">
        <div className="flex items-center gap-2 font-bold"><HardDrive size={18} /> Storage</div>
        {info === false && <p className="mt-2 text-sm text-mute">The server is not reachable, so usage cannot be shown.</p>}
        {info && info.cloud_enabled && (
          <div className="mt-3">
            <div className="flex items-baseline justify-between gap-3">
              <p className="text-sm text-mute">Cloud (Backblaze B2)</p>
              <p className="text-sm"><b className="tabular-nums">{bytes(info.cloud_bytes)}</b> <span className="text-mute">of {bytes(info.cloud_quota_bytes)} · {pct < 1 && pct > 0 ? '<1' : Math.round(pct)}%</span></p>
            </div>
            <div className="mt-2 h-2 rounded-full bg-line"><div className={`h-2 rounded-full ${pct >= 80 ? 'bg-red-400' : 'bg-accent'}`} style={{ width: `${pct > 0 ? Math.max(pct, 1.5) : 0}%` }} /></div>
            {parts && (
              <ul className="mt-3 space-y-1 text-sm text-mute">
                {row(`Songs (${info.songs - info.local_songs})`, parts.songs)}
                {row('Pictures', parts.covers)}
                {row('Library backups', parts.backups)}
                {parts.old_versions > 0 && row('Older hidden copies', parts.old_versions, 'Replaced files Backblaze still keeps. They count towards the limit.')}
                {parts.other > 0 && row('Other files', parts.other, 'Not made by TuneSpace.')}
              </ul>
            )}
            <p className="mt-2 text-xs text-mute">
              {info.cloud_measured ? 'Measured from your Backblaze bucket.' : 'Estimated from your song sizes (Backblaze could not be measured just now).'}{' '}
              The free plan has 10 GB; TuneSpace keeps some spare and stops using the cloud at {bytes(info.cloud_quota_bytes)}.{' '}
              <button onClick={measure} disabled={measuring} className="font-semibold text-accent disabled:opacity-60">{measuring ? 'Measuring…' : 'Measure now'}</button>
            </p>
            {pct >= 100 && <p className="mt-2 text-sm text-red-300">Cloud storage is full. New songs are saved on the server computer only. Delete songs to free space.</p>}
            {pct >= 80 && pct < 100 && <p className="mt-2 text-sm text-red-300">Cloud storage is almost full ({Math.round(pct)}%). Consider converting large FLAC files to MP3.</p>}
          </div>
        )}
        {info && !info.cloud_enabled && (
          <p className="mt-3 text-sm text-mute">Cloud storage is not set up, so songs are saved on the server computer only. Add your Backblaze details to the backend .env file to turn it on.</p>
        )}
        {info && <p className="mt-3 text-sm text-mute">On the server computer only: {info.local_songs} songs ({mb(info.local_bytes)} MB). {info.songs} songs in total.</p>}
        {info?.cloud_enabled && info.local_songs > 0 && (
          <button onClick={moveToCloud} disabled={moving} className="mt-3 rounded-full bg-accent text-bg px-5 py-2 font-bold disabled:opacity-60">
            {moving ? 'Moving…' : `Move ${info.local_songs} local song(s) to Backblaze`}
          </button>
        )}
        {moveMsg && <p role="status" className="mt-3 text-sm text-mute">{moveMsg}</p>}
      </section>
      <PhoneSongsSetting />
      <CrossfadeSetting />
      <EqualizerSetting ctx={ctx} />
      <DuplicatesSetting ctx={ctx} />
      <CleanNamesSetting ctx={ctx} />
      <section className="mt-6 hidden max-w-xl rounded-xl bg-surface p-5 md:block">
        <p className="font-bold">Keyboard shortcuts</p>
        <p className="mt-1 text-sm text-mute">On a computer. Press <kbd className="rounded border border-line px-1">?</kbd> anywhere to see them.</p>
        <ul className="mt-3 space-y-1.5 text-sm">
          {SHORTCUTS.map(([keys, what]) => (
            <li key={keys} className="flex items-center justify-between gap-4">
              <kbd className="rounded-md border border-line bg-raised px-2 py-0.5 font-mono text-xs whitespace-pre">{keys}</kbd>
              <span className="text-right text-mute">{what}</span>
            </li>
          ))}
        </ul>
      </section>
      <BackupSetting ctx={ctx} />
      <FastSwitchSetting ctx={ctx} />
      <PlaybackLog />
      <section className="mt-6 max-w-xl rounded-xl bg-surface p-5">
        <p className="font-bold">App version</p>
        <p className="mt-1 text-sm text-mute">This device runs the version built on <b className="text-ink">{buildLabel()}</b>. After you publish an update, it should show the new date.</p>
        <button onClick={loadLatest} disabled={!ctx.online} className="mt-3 rounded-full border border-line px-4 py-2 text-sm font-semibold disabled:opacity-50">Get the latest version</button>
        <p className="mt-2 text-xs text-mute">Reloads the app from the server. Your songs on this device, downloads and login are kept.</p>
      </section>
      <IntroSetting />
      <InstallApp />
      <AccountSection />
    </>
  )
}

function AccountSection() {
  const [cur, setCur] = useState('')
  const [next, setNext] = useState('')
  const [msg, setMsg] = useState('')
  const logout = () => { saveAuth(null); window.location.reload() }
  const change = async (e) => {
    e.preventDefault()
    try {
      saveAuth(await api.send('/auth/password', { current_password: cur, new_password: next }))
      setCur(''); setNext(''); setMsg('Password changed. Other devices have been logged out.')
    } catch (err) { setMsg(err.message) }
  }
  const input = 'rounded-lg bg-raised px-4 py-2.5 outline-none focus:ring-2 focus:ring-accent'
  return (
    <section className="mt-6 max-w-xl rounded-xl bg-surface p-5">
      <p className="font-bold">Account</p>
      <p className="mt-1 text-sm text-mute">Signed in as {getAuth()?.username}</p>
      <button onClick={logout} className="mt-3 inline-flex items-center gap-2 rounded-full border border-line px-4 py-2 font-semibold"><LogOut size={16} /> Log out</button>
      <form onSubmit={change} className="mt-5 flex flex-col gap-3">
        <p className="text-sm font-semibold">Change password</p>
        <input className={input} type="password" placeholder="Current password" autoComplete="current-password" value={cur} onChange={(e) => setCur(e.target.value)} required />
        <input className={input} type="password" placeholder="New password (at least 8 characters)" autoComplete="new-password" value={next} onChange={(e) => setNext(e.target.value)} minLength={8} required />
        <button className="self-start rounded-full bg-accent text-bg px-5 py-2 font-bold">Change password</button>
        {msg && <p role="status" className="text-sm text-mute">{msg}</p>}
      </form>
    </section>
  )
}

function PlaybackLog() {
  const [lines, setLines] = useState(readLog)
  const [msg, setMsg] = useState('')
  const copy = async () => {
    try { await navigator.clipboard.writeText(lines.join('\n')); setMsg('Copied. Paste it in your message.') } catch { setMsg('Could not copy. Select the text and copy it by hand.') }
  }
  return (
    <section className="mt-6 max-w-xl rounded-xl bg-surface p-5">
      <p className="font-bold">Playback log</p>
      <p className="mt-1 text-sm text-mute">What the player did, including while the screen was locked. Useful if songs stop in the background. Kept on this device only.</p>
      <div className="mt-3 max-h-64 overflow-auto rounded-lg bg-raised p-3 font-mono text-xs leading-relaxed text-mute">
        {lines.length ? [...lines].reverse().map((l, i) => <p key={i} className="whitespace-pre-wrap break-words">{l}</p>) : <p>Nothing yet. Play a few songs and come back.</p>}
      </div>
      <div className="mt-3 flex flex-wrap gap-2">
        <button onClick={() => setLines(readLog())} className="rounded-full border border-line px-4 py-2 text-sm font-semibold">Refresh</button>
        <button onClick={copy} disabled={!lines.length} className="rounded-full border border-line px-4 py-2 text-sm font-semibold disabled:opacity-50">Copy</button>
        <button onClick={() => { clearLog(); setLines([]); setMsg('') }} className="rounded-full border border-line px-4 py-2 text-sm font-semibold">Clear</button>
      </div>
      {msg && <p role="status" className="mt-2 text-sm text-mute">{msg}</p>}
      <div className="mt-4 text-sm text-mute">
        <p><b className="text-ink">APP WAS CLOSED BY THE PHONE</b> means Android stopped TuneSpace to save battery or memory. To prevent it:</p>
        <ol className="mt-1 list-decimal space-y-1 pl-5">
          <li>Phone Settings → Apps → <b>Chrome</b> → Battery → <b>Unrestricted</b> (the installed app runs inside Chrome).</li>
          <li>On Xiaomi, Redmi, Vivo, Oppo, Realme or OnePlus also turn on <b>Autostart</b> for Chrome, and lock TuneSpace in the recent-apps screen.</li>
          <li>In Settings above, set <b>Songs to load ahead</b> to 1 to use less memory.</li>
        </ol>
        <p className="mt-2"><b className="text-ink">PAUSED BY THE PHONE</b> means another app, a call, a notification sound or a headphone / Bluetooth disconnect took the sound.</p>
      </div>
    </section>
  )
}

function IntroSetting() {
  const [on, setOn] = useState(() => { try { return localStorage.getItem('tunespace_intro') !== 'off' } catch { return true } })
  const change = (v) => { setOn(v); try { localStorage.setItem('tunespace_intro', v ? 'on' : 'off') } catch {} }
  return (
    <section className="mt-6 max-w-xl rounded-xl bg-surface p-5">
      <label className="flex cursor-pointer items-center justify-between gap-4">
        <span>
          <span className="block font-bold">Opening animation</span>
          <span className="block text-sm text-mute">Play the TuneSpace logo animation when the app opens on this device. Tap it to skip.</span>
        </span>
        <input type="checkbox" checked={on} onChange={(e) => change(e.target.checked)} className="h-5 w-5 accent-[var(--color-accent)]" />
      </label>
    </section>
  )
}

// One setting: its name (and a short hint) on top, a full-width choice box below. Fits any phone screen.
const Choice = ({ label, hint, children }) => (
  <label className="mt-4 block text-sm">
    <span className="block font-semibold text-ink">{label}</span>
    {hint && <span className="mt-0.5 block text-mute">{hint}</span>}
    <span className="mt-2 block">{children}</span>
  </label>
)
const selectCls = 'w-full rounded-lg border border-line bg-raised px-3 py-2.5 text-base disabled:opacity-50'

function PhoneSongsSetting() {
  const [set, setSet] = useState(cacheSettings)
  const [use, setUse] = useState(cacheUsage)
  const refresh = () => { setSet(cacheSettings()); setUse(cacheUsage()) }
  useEffect(() => { const id = setInterval(() => setUse(cacheUsage()), 3000); return () => clearInterval(id) }, [])
  const change = async (patch) => { saveCacheSettings(patch); await removeOld(); refresh() }
  const toggle = async (on) => {
    if (!on && use.count && !window.confirm(`Turn this off and remove the ${use.count} song${use.count === 1 ? '' : 's'} kept on this phone?`)) return
    saveCacheSettings({ on })
    if (!on) await clearCache()
    refresh()
  }
  const clear = async () => {
    if (!window.confirm('Remove the songs kept from listening? Your downloads stay.')) return
    await clearCache({ downloads: false }); refresh()
  }
  const clearDownloads = async () => {
    if (!window.confirm('Remove ALL songs from this phone, including your downloads? They download again when you play them online.')) return
    await clearCache(); refresh()
  }
  const limit = set.mb * 1048576
  const pct = Math.min(100, (use.bytes / limit) * 100)
  const size = (mb) => (mb >= 1000 ? `${mb / 1000} GB` : `${mb} MB`)
  if (!phoneCacheWorks()) return null
  return (
    <section className="mt-6 max-w-xl rounded-xl bg-surface p-5">
      <label className="flex items-start justify-between gap-4">
        <span>
          <span className="block font-bold">Keep songs I listen to on this phone</span>
          <span className="mt-1 block text-sm text-mute">A song you listen to for 30 seconds is saved in the app’s private storage, so playing it again needs no download: no mobile data, and none of your daily Backblaze allowance.</span>
        </span>
        <input type="checkbox" checked={set.on} onChange={(e) => toggle(e.target.checked)} className="mt-1 h-5 w-5 shrink-0 accent-accent" />
      </label>
      {set.on && <>
        <div className="mt-4 flex items-baseline justify-between gap-3 text-sm">
          <span className="text-mute">{use.count} song{use.count === 1 ? '' : 's'} kept</span>
          <span><b className="tabular-nums">{bytes(use.bytes)}</b> <span className="text-mute">of {size(set.mb)}</span></span>
        </div>
        <div className="mt-2 h-2 rounded-full bg-line"><div className="h-2 rounded-full bg-accent" style={{ width: `${pct > 0 ? Math.max(pct, 1.5) : 0}%` }} /></div>
        <Choice label="Space to use" hint="When it is full, the song you have not played for the longest time makes room.">
          <select value={set.mb} onChange={(e) => change({ mb: Number(e.target.value) })} className={selectCls}>
            {SIZE_CHOICES.map((mb) => <option key={mb} value={mb}>{size(mb)}{mb === 500 ? ' (recommended)' : ''}</option>)}
          </select>
        </Choice>
        <Choice label="Remove songs not played for">
          <select value={set.days} onChange={(e) => change({ days: Number(e.target.value) })} className={selectCls}>
            {DAY_CHOICES.map((d) => <option key={d} value={d}>{d} days</option>)}
          </select>
        </Choice>
        <button onClick={clear} disabled={!use.count} className="mt-4 rounded-full border border-line px-4 py-2 text-sm font-semibold disabled:opacity-50">Clear kept songs</button>
        <p className="mt-3 text-xs text-mute">Kept only on this phone, inside the app (not in your gallery or Downloads). Clearing Chrome’s data or removing the app deletes them; a removed song simply downloads again when you play it.</p>
      </>}
      <div className="mt-5 border-t border-line pt-4">
        <p className="font-bold">Downloads</p>
        <p className="mt-1 text-sm text-mute">Songs, playlists and Favourites you chose to download. They play without internet and are never removed automatically. Use “Download” in a song’s ⋯ menu or on a playlist.</p>
        <p className="mt-2 text-sm"><b className="tabular-nums">{use.pinnedCount}</b> song{use.pinnedCount === 1 ? '' : 's'} · <b className="tabular-nums">{bytes(use.pinnedBytes)}</b></p>
        <button onClick={clearDownloads} disabled={!use.pinnedCount && !use.count} className="mt-3 rounded-full border border-line px-4 py-2 text-sm font-semibold disabled:opacity-50">Remove everything from this phone</button>
      </div>
    </section>
  )
}

const EQ_PRESETS = { Flat: [0, 0, 0], 'Bass boost': [6, 0, -1], Vocals: [-2, 4, 2], Treble: [-1, 0, 5], Loudness: [5, -1, 4] }
function EqualizerSetting({ ctx }) {
  const [set, setSet] = useState(eqSettings)
  const change = (v) => { const next = { ...set, ...v }; setSet(next); saveEq(next) }
  const running = eqRunning()
  const works = canFadeVolume() // iPhones and iPads do not allow it
  const corsOk = ctx.fastSwitch !== 'blocked'
  const needsRestart = set.on !== running
  const slider = (key, name) => (
    <label className="block text-sm">
      <span className="flex justify-between"><span className="font-semibold">{name}</span><span className="tabular-nums text-mute">{set[key] > 0 ? '+' : ''}{set[key]} dB</span></span>
      <input type="range" min="-12" max="12" step="1" value={set[key]} disabled={!set.on} onChange={(e) => change({ [key]: +e.target.value })} className="mt-1 w-full disabled:opacity-40" />
    </label>
  )
  return (
    <section className="mt-6 max-w-xl rounded-xl bg-surface p-5">
      <label className="flex items-start justify-between gap-4">
        <span>
          <span className="block font-bold">Equalizer</span>
          <span className="mt-1 block text-sm text-mute">Change bass, middle and treble. Optional and off unless you switch it on.</span>
        </span>
        <input type="checkbox" checked={set.on} disabled={!works || (!set.on && !corsOk)} onChange={(e) => change({ on: e.target.checked })} className="mt-1 h-5 w-5 shrink-0 accent-accent" />
      </label>
      {!works && <p className="mt-2 text-sm text-mute">Not available on iPhone and iPad.</p>}
      {works && !corsOk && !set.on && <p className="mt-2 text-sm text-mute">Needs the same Backblaze setting as “Load ahead” (see Playing with the screen off).</p>}
      {needsRestart && (
        <div className="mt-3 flex items-center justify-between gap-3 rounded-lg bg-accent/15 p-3 text-sm">
          <span>{set.on ? 'Restart the app to switch the equalizer on.' : 'Restart the app to switch the equalizer off completely.'}</span>
          <button onClick={() => window.location.reload()} className="shrink-0 rounded-full bg-accent px-4 py-1.5 font-bold text-bg">Restart</button>
        </div>
      )}
      {set.on && (
        <>
          <div className="mt-4 space-y-3">{slider('bass', 'Bass')}{slider('mid', 'Middle')}{slider('treble', 'Treble')}</div>
          <div className="mt-3 flex flex-wrap gap-2">
            {Object.entries(EQ_PRESETS).map(([n, [bass, mid, treble]]) => (
              <button key={n} onClick={() => change({ bass, mid, treble })}
                className={`rounded-full px-3 py-1 text-xs font-semibold ${set.bass === bass && set.mid === mid && set.treble === treble ? 'bg-ink text-bg' : 'bg-raised hover:bg-line'}`}>{n}</button>
            ))}
          </div>
          <p className="mt-3 text-xs text-mute">On a phone, test it with the screen off: on some phones sound processing pauses when the screen is locked. If the music stops between songs or when locked, switch the equalizer off.</p>
        </>
      )}
    </section>
  )
}

// What happens between two songs: nothing (straight on), a short pause, or a crossfade (they overlap and blend).
function CrossfadeSetting() {
  const read = () => {
    try {
      const gap = Number(localStorage.getItem(GAP_KEY)) || 0
      const fade = Number(localStorage.getItem(CROSSFADE_KEY)) || 0
      return gap ? `gap:${gap}` : fade ? `fade:${fade}` : 'none'
    } catch { return 'none' }
  }
  const [choice, setChoice] = useState(read)
  const change = (v) => {
    const [kind, n] = v.split(':')
    try {
      localStorage.setItem(GAP_KEY, kind === 'gap' ? n : '0')
      localStorage.setItem(CROSSFADE_KEY, kind === 'fade' ? n : '0')
    } catch {}
    setChoice(v)
  }
  const works = canFadeVolume()
  return (
    <section className="mt-6 max-w-xl rounded-xl bg-surface p-5">
      <p className="font-bold">Between songs</p>
      <Choice label="When one song ends and the next begins">
        <select value={choice} onChange={(e) => change(e.target.value)} className={selectCls}>
          <option value="none">No gap (straight on)</option>
          {[0.5, 1, 2].map((n) => <option key={n} value={`gap:${n}`}>Pause of {n} second{n === 1 ? '' : 's'}</option>)}
          {works && [2, 4, 6, 8, 10, 12].map((n) => <option key={n} value={`fade:${n}`}>Crossfade {n} seconds (songs overlap)</option>)}
        </select>
      </Choice>
      {choice.startsWith('fade') && <p className="mt-2 text-sm text-mute">The end of each song blends into the next one, so they overlap. Pressing Next, repeating one song, or a sleep timer about to stop the music skips the blend.</p>}
      {choice.startsWith('gap') && <p className="mt-2 text-sm text-mute">A short silence after each song. With the screen off the phone may make it a little longer (up to about a second).</p>}
      {!works && <p className="mt-2 text-sm text-mute">Crossfade is not available on iPhone and iPad (Apple does not let web apps change the volume).</p>}
    </section>
  )
}

// Removes download-site names ("… :: SenSongsMp3.Co", "- MassTamilan") from your songs' details: check first, then clean.
function CleanNamesSetting({ ctx }) {
  const [found, setFound] = useState(null)
  const [busy, setBusy] = useState(false)
  const [done, setDone] = useState('')
  const check = async () => { setBusy(true); setDone(''); try { setFound(await api.post('/songs/clean-names')) } catch (e) { setDone(`Could not check: ${e.message}`) } setBusy(false) }
  const apply = async () => {
    setBusy(true)
    try {
      const r = await api.post('/songs/clean-names?apply=true')
      await ctx.refreshSongs()
      setFound(null); setDone(`Cleaned ${r.songs} song${r.songs === 1 ? '' : 's'}.`)
    } catch (e) { setDone(`Could not clean: ${e.message}`) }
    setBusy(false)
  }
  const label = { title: 'Title', artist: 'Singer', album: 'Movie / album', genre: 'Genre' }
  return (
    <section className="mt-6 max-w-xl rounded-xl bg-surface p-5">
      <p className="font-bold">Clean up song names</p>
      <p className="mt-1 text-sm text-mute">Removes website names like “:: SenSongsMp3.Co” or “- MassTamilan” and leftover track numbers. New uploads are cleaned automatically; check your existing songs here. You see every change before anything is saved.</p>
      <button onClick={check} disabled={busy || !ctx.online} className="mt-3 rounded-full border border-line px-4 py-2 text-sm font-semibold disabled:opacity-60">{busy && !found ? 'Checking…' : 'Check my songs'}</button>
      {found && !found.songs && <p className="mt-3 text-sm text-mute">All song names are already clean.</p>}
      {found?.songs > 0 && (
        <>
          <p className="mt-3 text-sm"><b>{found.songs}</b> song{found.songs === 1 ? '' : 's'} can be cleaned:</p>
          <ul className="mt-2 max-h-80 space-y-2 overflow-y-auto rounded-lg bg-raised p-3 text-sm">
            {found.changes.map((c) => (
              <li key={c.id}>
                {Object.entries(c.changes).map(([field, { from, to }]) => (
                  <p key={field} className="break-words"><span className="text-mute">{label[field]}: </span><span className="text-mute line-through">{from}</span> → <b>{to}</b></p>
                ))}
              </li>
            ))}
          </ul>
          <div className="mt-3 flex gap-2">
            <button onClick={apply} disabled={busy} className="rounded-full bg-accent px-4 py-2 text-sm font-bold text-bg disabled:opacity-60">{busy ? 'Cleaning…' : `Clean ${found.songs} song${found.songs === 1 ? '' : 's'}`}</button>
            <button onClick={() => setFound(null)} className="rounded-full border border-line px-4 py-2 text-sm font-semibold">Cancel</button>
          </div>
        </>
      )}
      {done && <p role="status" className="mt-3 text-sm text-mute">{done}</p>}
    </section>
  )
}

// Your library as a file to keep (extra safety on top of the automatic backups in Backblaze).
function BackupSetting({ ctx }) {
  const [busy, setBusy] = useState('')
  const [msg, setMsg] = useState('')
  const save = async (format) => {
    setBusy(format); setMsg('')
    try {
      const res = await fetch(`${API_ORIGIN}/api/backup?format=${format}`, { headers: { Authorization: `Bearer ${getAuth()?.token}` } })
      if (!res.ok) throw new Error(res.status === 401 ? 'please log in again' : `server answered ${res.status}`)
      const name = /filename="?([^";]+)/.exec(res.headers.get('content-disposition') || '')?.[1] || `tunespace-backup.${format}`
      const url = URL.createObjectURL(await res.blob())
      const a = document.createElement('a'); a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove()
      setTimeout(() => URL.revokeObjectURL(url), 10000)
      setMsg(`Saved ${name} to your downloads.`)
    } catch (e) { setMsg(`Could not download: ${e.message}`) }
    setBusy('')
  }
  return (
    <section className="mt-6 max-w-xl rounded-xl bg-surface p-5">
      <p className="font-bold">Library backup</p>
      <p className="mt-1 text-sm text-mute">Your library is already backed up to Backblaze automatically. These files are an extra copy you keep yourself. The songs themselves stay in Backblaze.</p>
      <div className="mt-3 flex flex-wrap gap-2">
        <button onClick={() => save('db')} disabled={!!busy || !ctx.online} className="rounded-full border border-line px-4 py-2 text-sm font-semibold disabled:opacity-60">{busy === 'db' ? 'Preparing…' : 'Full backup (.db)'}</button>
        <button onClick={() => save('json')} disabled={!!busy || !ctx.online} className="rounded-full border border-line px-4 py-2 text-sm font-semibold disabled:opacity-60">{busy === 'json' ? 'Preparing…' : 'Readable list (.json)'}</button>
      </div>
      <p className="mt-2 text-xs text-mute">Full backup: everything (songs list, playlists, favourites, history, play counts), restorable as is. Readable list: your songs, playlists and favourites, to look at in any text editor.</p>
      {msg && <p role="status" className="mt-2 text-sm text-mute">{msg}</p>}
    </section>
  )
}

function DuplicatesSetting({ ctx }) {
  const [groups, setGroups] = useState(null)
  const [busy, setBusy] = useState(false)
  const check = async () => { setBusy(true); try { setGroups(await api.get('/songs/duplicates')) } catch { setGroups(false) } setBusy(false) }
  const remove = async (s) => {
    if (!window.confirm(`Delete this copy of “${s.title}” permanently? The other copy stays.`)) return
    await ctx.deleteSong(s.id)
    check()
  }
  return (
    <section className="mt-6 max-w-xl rounded-xl bg-surface p-5">
      <p className="font-bold">Duplicate songs</p>
      <p className="mt-1 text-sm text-mute">New uploads that are already in your library are skipped automatically. Songs added before that can be checked here.</p>
      <button onClick={check} disabled={busy} className="mt-3 rounded-full border border-line px-4 py-2 text-sm font-semibold disabled:opacity-60">{busy ? 'Checking…' : 'Find duplicates'}</button>
      {groups === false && <p className="mt-3 text-sm text-mute">The server could not be reached.</p>}
      {groups && !groups.length && <p className="mt-3 text-sm text-mute">No duplicates. Every song is stored once.</p>}
      {groups && groups.map((g, n) => (
        <div key={n} className="mt-3 rounded-lg bg-raised p-3">
          <p className="text-xs font-semibold uppercase tracking-wide text-mute">The same file, {g.length} times</p>
          {g.map((s) => (
            <div key={s.id} className="mt-2 flex items-center justify-between gap-3 text-sm">
              <span className="min-w-0"><span className="block truncate font-semibold">{s.title}</span><span className="block truncate text-mute">{s.artist} · {s.album}</span></span>
              <button onClick={() => remove(s)} className="shrink-0 rounded-full border border-line px-3 py-1 text-xs font-semibold">Delete this copy</button>
            </div>
          ))}
        </div>
      ))}
    </section>
  )
}

function FastSwitchSetting({ ctx }) {
  const s = ctx.fastSwitch
  const [mode, setMode] = useState(() => { try { return localStorage.getItem(PLAYMODE_KEY) || 'memory' } catch { return 'memory' } })
  const changeMode = (v) => { setMode(v); try { localStorage.setItem(PLAYMODE_KEY, v) } catch {} }
  const [keep, setKeep] = useState(() => { try { return localStorage.getItem(KEEPALIVE_KEY) !== 'off' } catch { return true } })
  const changeKeep = (on) => { setKeep(on); try { localStorage.setItem(KEEPALIVE_KEY, on ? 'on' : 'off') } catch {} }
  const [ahead, setAhead] = useState(() => { try { return localStorage.getItem('tunespace_ahead') || '2' } catch { return '2' } })
  const changeAhead = (v) => { setAhead(v); try { localStorage.setItem('tunespace_ahead', v) } catch {} }
  return (
    <section className="mt-6 max-w-xl rounded-xl bg-surface p-5">
      <p className="font-bold">Playing with the screen off</p>
      {isAndroid() && (
        <label className="mt-2 flex items-start justify-between gap-4 text-sm">
          <span className="text-mute"><b className="text-ink">Keep the lock-screen player between songs</b><br />A silent sound runs alongside the music, so Android does not take the sound away when one song ends. Recommended.</span>
          <input type="checkbox" checked={keep} onChange={(e) => changeKeep(e.target.checked)} className="mt-1 h-5 w-5 shrink-0 accent-accent" />
        </label>
      )}
      <Choice label="How songs are played">
        <select value={mode} onChange={(e) => changeMode(e.target.value)} className={selectCls}>
          <option value="memory">Load ahead (instant start)</option>
          <option value="stream">Stream each song</option>
        </select>
      </Choice>
      <p className="mt-2 text-sm text-mute">
        {mode === 'stream'
          ? 'Every song streams from the internet when it starts, so each new song may take a moment to begin.'
          : 'The next songs are downloaded while the current one plays, so each one starts at once.'}
      </p>
      <Choice label="Songs to load ahead"
        hint={mode === 'stream' ? 'Only used with “Load ahead”.' : 'Fewer uses less mobile data and less of your daily Backblaze download allowance (songs you skip were loaded for nothing).'}>
        <select value={ahead} disabled={mode === 'stream'} onChange={(e) => changeAhead(e.target.value)} className={selectCls}>
          {[1, 2, 3, 4].map((n) => <option key={n} value={n}>{n} {n === 1 ? 'song' : 'songs'}{n === 1 ? ' (saves data)' : n === 2 ? ' (recommended)' : ''}</option>)}
        </select>
      </Choice>
      {mode === 'stream' ? null : <>
      {s === 'ok' && <p className="mt-2 text-sm text-mute">Working. The next song is loaded in advance, so it starts at once, even with the screen off.</p>}
      {s === 'unknown' && <p className="mt-2 text-sm text-mute">Not tested yet. Play a song for a few seconds and come back to see the result.</p>}
      {s === 'blocked' && (
        <div className="mt-2 text-sm text-mute">
          <p>Not available yet: your song storage does not allow the app to load songs in advance, so each new song waits 2 to 3 seconds. One setting in Backblaze fixes it:</p>
          <ol className="mt-2 list-decimal space-y-1 pl-5">
            <li>Sign in to Backblaze and open <b>Buckets</b>, then your bucket, then <b>CORS Rules</b>.</li>
            <li>Choose <b>Share everything in this bucket with every origin</b> and apply it to the <b>S3-compatible API</b>.</li>
            <li>Save, then reload TuneSpace and play a song.</li>
          </ol>
          <p className="mt-2">Your songs stay private: they still need the signed link that only your login creates.</p>
        </div>
      )}
      </>}
    </section>
  )
}
