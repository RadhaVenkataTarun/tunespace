import { useEffect, useRef, useState } from 'react'
import { MoreHorizontal, Check, Plus, Pencil, Trash2, ListStart, ListEnd } from 'lucide-react'

// The "..." menu next to a song: play next / add to queue, edit details and picture, add to a playlist, delete.
export default function SongMenu({ song, ctx }) {
  const [open, setOpen] = useState(false)
  const ref = useRef(null)
  useEffect(() => {
    if (!open) return
    const close = (e) => { if (!ref.current?.contains(e.target)) setOpen(false) }
    document.addEventListener('mousedown', close)
    return () => document.removeEventListener('mousedown', close)
  }, [open])

  const item = 'flex w-full items-center gap-2 rounded-md px-3 py-2 text-left text-sm hover:bg-line'
  const create = async () => {
    const name = window.prompt('Name for the new playlist')
    if (name?.trim()) { await ctx.createPlaylist(name.trim(), song.id); setOpen(false) }
  }
  return (
    <div ref={ref} className="relative">
      <button onClick={() => setOpen(!open)} aria-label="More options" aria-expanded={open} title="More options" className="p-2 text-mute hover:text-ink">
        <MoreHorizontal size={18} />
      </button>
      {open && (
        <div role="menu" className="absolute right-0 top-full z-30 mt-1 w-64 max-h-80 overflow-y-auto rounded-lg border border-line bg-raised p-1 shadow-xl">
          <button onClick={() => { ctx.playNext(song); setOpen(false) }} className={item}><ListStart size={16} /> Play next</button>
          <button onClick={() => { ctx.addToQueue(song); setOpen(false) }} className={item}><ListEnd size={16} /> Add to queue</button>
          <div className="my-1 border-t border-line" />
          <button onClick={() => { ctx.setEditing(song); setOpen(false) }} className={item}><Pencil size={16} /> Edit details and picture</button>
          <button onClick={() => { setOpen(false); window.confirm(`Delete "${song.title}" permanently?`) && ctx.deleteSong(song.id) }} className={item}><Trash2 size={16} /> Delete song</button>
          <p className="px-3 pt-3 pb-1 text-xs font-semibold uppercase tracking-wide text-mute">Add to playlist</p>
          <button onClick={create} className={`${item} font-semibold`}><Plus size={16} /> New playlist…</button>
          {ctx.playlists.map((p) => {
            const has = p.song_ids.includes(song.id)
            return (
              <button key={p.id} disabled={has} onClick={() => { ctx.addToPlaylist(p.id, song.id); setOpen(false) }} className={`${item} justify-between disabled:opacity-60`}>
                <span className="truncate">{p.name}</span>
                {has && <Check size={16} className="text-accent" />}
              </button>
            )
          })}
        </div>
      )}
    </div>
  )
}
