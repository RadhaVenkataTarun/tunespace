import { Heart, X, ListMusic } from 'lucide-react'
import { Link } from 'react-router-dom'
import Cover from './Cover'
import Lyrics from './Lyrics'
import { albumGroups, splitArtists } from '../data'

// Right-hand panel on wide screens: the song that is playing (or paused), and what comes next.
export default function NowPlayingPanel({ ctx, onClose }) {
  const { current: s, queue, index } = ctx
  if (!s?.id || !queue.length) return null
  const fav = ctx.favs.has(s.id)
  const next = []
  for (let k = index + 1; k < queue.length && next.length < 3; k++) next.push({ song: queue[k], at: k })
  if (ctx.repeat === 'all') for (let k = 0; k < index && next.length < 3; k++) next.push({ song: queue[k], at: k })

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto p-4">
      <div className="mb-4 flex items-center justify-between gap-2">
        <p className="truncate font-bold">{ctx.playing ? 'Now playing' : 'Paused'}</p>
        <button onClick={onClose} aria-label="Hide the now playing panel" title="Hide" className="rounded-full p-1.5 text-mute hover:bg-raised hover:text-ink"><X size={18} /></button>
      </div>
      <Cover hue={s.hue} src={s.cover} className="aspect-square h-auto w-full rounded-xl! shadow-2xl" />
      <div className="mt-5 flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="truncate text-2xl font-extrabold tracking-tight">{s.title}</p>
          <p className="truncate text-mute">
            {splitArtists(s.artist).map((n, i, all) => <span key={n}><Link to={`/artist/${encodeURIComponent(n)}`} className="hover:text-ink hover:underline">{n}</Link>{i < all.length - 1 ? ', ' : ''}</span>)}
          </p>
        </div>
        <button onClick={() => ctx.toggleFav(s.id)} aria-label={fav ? 'Remove from Liked Songs' : 'Add to Liked Songs'} className={`mt-1 shrink-0 p-1 ${fav ? 'text-accent' : 'text-mute hover:text-ink'}`}>
          <Heart size={24} fill={fav ? 'currentColor' : 'none'} />
        </button>
      </div>
      {s.album && (() => {
        const g = albumGroups(ctx.songs || []).find((x) => x.list.some((y) => y.id === s.id))
        return <p className="mt-3 truncate text-sm text-mute">From {g ? <Link to={`/album/${encodeURIComponent(g.key)}`} className="text-ink hover:underline">{s.album}</Link> : <span className="text-ink">{s.album}</span>}</p>
      })()}

      <div className="mt-6 rounded-xl bg-accent/15 p-4">
        <p className="mb-2 font-bold">Lyrics</p>
        <Lyrics ctx={ctx} song={s} />
      </div>

      <div className="mt-4 rounded-xl bg-raised p-4">
        <div className="mb-2 flex items-center justify-between gap-2">
          <p className="font-bold">Next in queue</p>
          <button onClick={() => ctx.setQueueOpen(true)} className="text-sm font-semibold text-mute hover:text-ink">Open queue</button>
        </div>
        {next.length ? next.map(({ song, at }) => (
          <button key={`${song.qkey ?? song.id}-${at}`} onClick={() => ctx.jump(at)} className="flex w-full items-center gap-3 rounded-lg p-2 text-left hover:bg-line">
            <Cover hue={song.hue} src={song.cover} className="h-11 w-11" />
            <span className="min-w-0">
              <span className="block truncate font-semibold">{song.title}</span>
              <span className="block truncate text-sm text-mute">{song.artist}</span>
            </span>
          </button>
        )) : (
          <p className="flex items-center gap-2 py-2 text-sm text-mute"><ListMusic size={16} /> Nothing after this song.</p>
        )}
      </div>
    </div>
  )
}
