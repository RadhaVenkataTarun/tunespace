import { Play, Pause, Heart, Minus, Cloud, HardDrive, ChevronUp, ChevronDown, ChevronsUp, ArrowDownCircle } from 'lucide-react'
import Cover from './Cover'
import Tip from './Tip'
import SongMenu from './SongMenu'
import { fmt } from '../data'

// reorder(from, to): when given, each row shows arrows to move the song instead of the usual buttons.
export default function SongList({ list, ctx, onRemove, reorder, showPlays }) {
  const { current, playing, play, favs, toggleFav } = ctx
  if (!list.length) return null
  return (
    <ul className="flex flex-col">
      {list.map((s, i) => {
        const active = current.id === s.id
        const away = ctx.online === false && !ctx.kept?.has(s.id) // offline, and this song is not on the phone
        return (
          <li key={s.id} className={`group flex items-center gap-3 rounded-lg px-2 py-2 hover:bg-raised/70 ${away ? 'opacity-40' : ''}`}>
            <button
              onClick={() => play(s, list)}
              aria-label={`Play ${s.title}`}
              title={active && playing ? 'Pause' : 'Play'}
              className="relative w-11 h-11 shrink-0 rounded-lg overflow-hidden"
            >
              <Cover hue={s.hue} src={s.cover} className="w-11 h-11" />
              <span className="absolute inset-0 grid place-items-center bg-black/55 opacity-0 group-hover:opacity-100 focus-visible:opacity-100">
                {active && playing ? <Pause size={18} fill="white" /> : <Play size={18} fill="white" />}
              </span>
            </button>
            <div className="min-w-0 flex-1">
              <p className={`truncate font-semibold ${active ? 'text-accent' : ''}`}>{s.title}</p>
              <p className="flex items-center gap-1 truncate text-sm text-mute">
                {ctx.pinned?.has(s.id) && <ArrowDownCircle size={14} className="shrink-0 text-accent" aria-label="Downloaded" />}
                <span className="truncate">{away ? (ctx.connecting ? 'Available in a moment' : 'Needs internet') : s.artist}</span>
              </p>
            </div>
            <p className="hidden md:block w-48 truncate text-sm text-mute">{s.album}</p>
            {showPlays && <span className="shrink-0 text-xs text-mute tabular-nums">{s.plays} {s.plays === 1 ? 'play' : 'plays'}</span>}
            {reorder ? (
              <span className="flex shrink-0 items-center">
                <button onClick={() => reorder(i, 0)} disabled={i === 0} aria-label={`Move ${s.title} to the top`} title="Move to the top" className="p-2 text-mute hover:text-ink disabled:opacity-30"><ChevronsUp size={18} /></button>
                <button onClick={() => reorder(i, i - 1)} disabled={i === 0} aria-label={`Move ${s.title} up`} title="Move up" className="p-2 text-mute hover:text-ink disabled:opacity-30"><ChevronUp size={20} /></button>
                <button onClick={() => reorder(i, i + 1)} disabled={i === list.length - 1} aria-label={`Move ${s.title} down`} title="Move down" className="p-2 text-mute hover:text-ink disabled:opacity-30"><ChevronDown size={20} /></button>
              </span>
            ) : <>
            {s.remote && (
              <Tip label={s.storage === 'b2' ? 'Stored in Backblaze (cloud)' : 'Stored on the server computer only'} className="hidden md:inline-flex">
                <span className={s.storage === 'b2' ? 'text-accent' : 'text-mute'}>
                  {s.storage === 'b2' ? <Cloud size={16} /> : <HardDrive size={16} />}
                </span>
              </Tip>
            )}
            {s.remote && <SongMenu song={s} ctx={ctx} />}
            <Tip label={favs.has(s.id) ? 'Remove from favourites' : 'Add to favourites'}>
              <button onClick={() => toggleFav(s.id)} aria-label="Favourite" className="p-2 text-mute hover:text-ink">
                <Heart size={18} className={favs.has(s.id) ? 'text-accent' : ''} fill={favs.has(s.id) ? 'currentColor' : 'none'} />
              </button>
            </Tip>
            {onRemove && (
              <Tip label="Remove from this playlist">
                <button onClick={() => onRemove(s)} aria-label="Remove from this playlist" className="p-2 text-mute hover:text-ink"><Minus size={18} /></button>
              </Tip>
            )}
            <span className="w-10 text-right text-sm text-mute tabular-nums">{fmt(s.dur)}</span>
            </>}
          </li>
        )
      })}
    </ul>
  )
}
