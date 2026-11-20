import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { MoreHorizontal, Check, Plus, Pencil, Trash2, ListStart, ListEnd, X, ArrowDownCircle, CircleSlash } from 'lucide-react'
import Cover from './Cover'
import { useBackStep } from '../backstep'

// Phones get a panel that slides up from the bottom (always fully visible);
// computers get a small dropdown next to the button.
const isWide = () => window.matchMedia?.('(min-width: 768px)').matches ?? true

// The "..." menu next to a song: play next / add to queue, edit details and picture, add to a playlist, delete.
export default function SongMenu({ song, ctx }) {
  const [open, setOpen] = useState(false)
  const [wide, setWide] = useState(isWide)
  const button = useRef(null)
  useBackStep(open && !wide, () => setOpen(false)) // phone: back closes the menu panel
  const menu = useRef(null)

  useEffect(() => {
    if (!open) return
    const close = (e) => { if (!button.current?.contains(e.target) && !menu.current?.contains(e.target)) setOpen(false) }
    const esc = (e) => { if (e.key === 'Escape') setOpen(false) }
    document.addEventListener('pointerdown', close)
    document.addEventListener('keydown', esc)
    return () => { document.removeEventListener('pointerdown', close); document.removeEventListener('keydown', esc) }
  }, [open])

  const toggle = () => { setWide(isWide()); setOpen(!open) }
  const done = (fn) => () => { setOpen(false); fn() }
  const create = async () => {
    const name = window.prompt('Name for the new playlist')
    if (name?.trim()) { await ctx.createPlaylist(name.trim(), song.id); setOpen(false) }
  }

  const item = wide
    ? 'flex w-full items-center gap-2 rounded-md px-3 py-2 text-left text-sm hover:bg-line'
    : 'flex w-full items-center gap-3 rounded-lg px-3 py-3 text-left text-base active:bg-line'
  const icon = wide ? 16 : 20
  const options = (
    <>
      <button onClick={done(() => ctx.playNext(song))} className={item}><ListStart size={icon} /> Play next</button>
      <button onClick={done(() => ctx.addToQueue(song))} className={item}><ListEnd size={icon} /> Add to queue</button>
      {ctx.download && (ctx.pinned?.has(song.id)
        ? <button onClick={done(() => ctx.removeDownload(song))} className={item}><CircleSlash size={icon} /> Remove download</button>
        : <button onClick={done(() => ctx.download(song))} className={item}><ArrowDownCircle size={icon} /> Download (play without internet)</button>)}
      <div className="my-1 border-t border-line" />
      <button onClick={done(() => ctx.setEditing(song))} className={item}><Pencil size={icon} /> Edit details and picture</button>
      <button onClick={done(() => window.confirm(`Delete "${song.title}" permanently?`) && ctx.deleteSong(song.id))} className={item}><Trash2 size={icon} /> Delete song</button>
      <p className="px-3 pt-3 pb-1 text-xs font-semibold uppercase tracking-wide text-mute">Add to playlist</p>
      <button onClick={create} className={`${item} font-semibold`}><Plus size={icon} /> New playlist…</button>
      {ctx.playlists.map((p) => {
        const has = p.song_ids.includes(song.id)
        return (
          <button key={p.id} disabled={has} onClick={done(() => ctx.addToPlaylist(p.id, song.id))} className={`${item} justify-between disabled:opacity-60`}>
            <span className="truncate">{p.name}</span>
            {has && <Check size={icon} className="shrink-0 text-accent" />}
          </button>
        )
      })}
    </>
  )

  return (
    <div className="relative">
      <button ref={button} onClick={toggle} aria-label="More options" aria-expanded={open} title="More options" className="p-2 text-mute hover:text-ink">
        <MoreHorizontal size={18} />
      </button>

      {open && wide && (
        <div ref={menu} role="menu" className="absolute right-0 top-full z-30 mt-1 w-64 max-h-80 overflow-y-auto rounded-lg border border-line bg-raised p-1 shadow-xl">
          {options}
        </div>
      )}

      {open && !wide && createPortal(
        <div className="fixed inset-0 z-50 flex flex-col justify-end bg-black/60">
          <div ref={menu} role="menu" aria-label={`Options for ${song.title}`}
            className="max-h-[80vh] overflow-y-auto rounded-t-2xl border-t border-line bg-raised px-2 pt-2 pb-[calc(0.75rem+env(safe-area-inset-bottom))] shadow-2xl">
            <div className="mx-auto mb-2 h-1 w-10 rounded-full bg-line" />
            <div className="flex items-center gap-3 px-3 pb-3 border-b border-line mb-1">
              <Cover hue={song.hue} src={song.cover} className="w-12 h-12 shrink-0" />
              <span className="min-w-0 flex-1">
                <span className="block truncate font-bold">{song.title}</span>
                <span className="block truncate text-sm text-mute">{song.artist}</span>
              </span>
              <button onClick={() => setOpen(false)} aria-label="Close" className="p-2 text-mute"><X size={20} /></button>
            </div>
            {options}
          </div>
        </div>,
        document.body,
      )}
    </div>
  )
}
