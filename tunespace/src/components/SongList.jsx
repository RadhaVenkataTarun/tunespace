import { useRef, useState } from 'react'
import { Play, Pause, Heart, Minus, Cloud, HardDrive, ChevronUp, ChevronDown, ChevronsUp, ArrowDownCircle, Check } from 'lucide-react'
import Cover from './Cover'
import Tip from './Tip'
import SongMenu from './SongMenu'
import { fmt } from '../data'
import { useSelection } from '../selection'

// reorder(from, to): when given, each row shows arrows to move the song instead of the usual buttons.
// Dragging songs (computers with a mouse): onto a playlist or Liked Songs in the library panel, or within a
// playlist to change the order (`onDragMove(from, to)`). A ticked song drags the whole selection.
export const DRAG_TYPE = 'application/x-tunespace-songs'
let dragging = null // { list, index } while a song from a list is being dragged
const canDrag = () => typeof window !== 'undefined' && !!window.matchMedia?.('(pointer: fine)').matches

// Selecting songs: long-press a song (or "Select" on a computer); while selecting, tapping a song ticks it.
export default function SongList({ list, ctx, onRemove, reorder, showPlays, onDragMove }) {
  const { current, playing, play, favs, toggleFav } = ctx
  const sel = useSelection()
  const press = useRef({ timer: 0, fired: false, x: 0, y: 0 })
  const token = useRef({})
  const [over, setOver] = useState(null)
  if (!list.length) return null
  const drag = canDrag()
  const selecting = sel.on && !reorder
  const allHere = selecting && list.every((s) => sel.ids.has(s.id))
  const startPress = (e, s) => {
    if (reorder || sel.on || e.button > 0) return
    const p = press.current
    p.fired = false; p.x = e.clientX; p.y = e.clientY
    clearTimeout(p.timer)
    p.timer = setTimeout(() => { p.fired = true; sel.start(s.id); navigator.vibrate?.(15) }, 500)
  }
  const movePress = (e) => { const p = press.current; if (Math.abs(e.clientX - p.x) > 10 || Math.abs(e.clientY - p.y) > 10) clearTimeout(p.timer) }
  const endPress = () => clearTimeout(press.current.timer)
  const tap = (s) => {
    if (press.current.fired) { press.current.fired = false; return } // the long-press already selected it
    if (selecting) sel.toggle(s.id)
    else play(s, list)
  }
  return (
    <>
    {!reorder && list.length > 1 && (
      <div className={`justify-end gap-3 px-2 text-sm ${selecting ? 'flex' : 'hidden md:flex'}`}>
        {selecting
          ? <button onClick={() => sel.set(allHere ? [...sel.ids].filter((id) => !list.some((s) => s.id === id)) : [...new Set([...sel.ids, ...list.map((s) => s.id)])])} className="font-semibold text-accent">{allHere ? 'Untick these' : `Select all ${list.length}`}</button>
          : <button onClick={() => sel.start(null)} className="font-semibold text-mute hover:text-ink">Select</button>}
      </div>
    )}
    <ul className="flex flex-col">
      {list.map((s, i) => {
        const active = current.id === s.id
        const away = ctx.online === false && !ctx.kept?.has(s.id) // offline, and this song is not on the phone
        const ticked = selecting && sel.ids.has(s.id)
        return (
          <li key={s.id}
            onPointerDown={(e) => startPress(e, s)} onPointerMove={movePress} onPointerUp={endPress} onPointerCancel={endPress} onPointerLeave={endPress}
            onContextMenu={(e) => { if (press.current.fired || selecting) e.preventDefault() }}
            onClick={selecting ? () => tap(s) : undefined}
            aria-selected={selecting ? ticked : undefined}
            draggable={drag && !reorder}
            onDragStart={(e) => {
              clearTimeout(press.current.timer)
              const ids = sel.on && sel.ids.has(s.id) ? [...sel.ids] : [s.id]
              e.dataTransfer.setData(DRAG_TYPE, JSON.stringify(ids))
              e.dataTransfer.setData('text/plain', ids.length > 1 ? `${ids.length} songs` : s.title)
              e.dataTransfer.effectAllowed = 'copyMove'
              dragging = { list: token.current, index: i }
            }}
            onDragEnd={() => { dragging = null; setOver(null) }}
            onDragOver={onDragMove ? (e) => { if (dragging?.list === token.current) { e.preventDefault(); e.dataTransfer.dropEffect = 'move'; if (over !== i) setOver(i) } } : undefined}
            onDragLeave={onDragMove ? () => setOver((v) => (v === i ? null : v)) : undefined}
            onDrop={onDragMove ? (e) => {
              if (dragging?.list !== token.current) return
              e.preventDefault()
              if (dragging.index !== i) onDragMove(dragging.index, i)
              dragging = null; setOver(null)
            } : undefined}
            className={`group flex select-none items-center gap-3 rounded-lg px-2 py-2 hover:bg-raised/70 ${away ? 'opacity-40' : ''} ${ticked ? 'bg-accent/15' : ''} ${selecting ? 'cursor-pointer' : ''} ${over === i ? 'shadow-[inset_0_2px_0_var(--color-accent)]' : ''}`}>
            {selecting && (
              <span aria-hidden="true" className={`grid h-6 w-6 shrink-0 place-items-center rounded-md border-2 ${ticked ? 'border-accent bg-accent text-bg' : 'border-mute'}`}>{ticked && <Check size={16} strokeWidth={3} />}</span>
            )}
            <button
              onClick={(e) => { if (selecting) return; e.stopPropagation(); tap(s) }}
              tabIndex={selecting ? -1 : undefined}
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
            {selecting ? null : reorder ? (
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
    </>
  )
}
