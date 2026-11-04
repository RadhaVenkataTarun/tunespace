import { useEffect, useRef, useState } from 'react'
import { ListPlus, Check, Plus } from 'lucide-react'

// The "+" button next to a song: add it to a playlist or start a new one.
export default function PlaylistMenu({ song, ctx }) {
  const [open, setOpen] = useState(false)
  const ref = useRef(null)
  useEffect(() => {
    if (!open) return
    const close = (e) => { if (!ref.current?.contains(e.target)) setOpen(false) }
    document.addEventListener('mousedown', close)
    return () => document.removeEventListener('mousedown', close)
  }, [open])

  const create = async () => {
    const name = window.prompt('Name for the new playlist')
    if (name?.trim()) { await ctx.createPlaylist(name.trim(), song.id); setOpen(false) }
  }
  return (
    <div ref={ref} className="relative">
      <button onClick={() => setOpen(!open)} aria-label="Add to playlist" aria-expanded={open} title="Add to playlist" className="p-2 text-mute hover:text-ink">
        <ListPlus size={18} />
      </button>
      {open && (
        <div role="menu" className="absolute right-0 top-full z-30 mt-1 w-60 max-h-64 overflow-y-auto rounded-lg border border-line bg-raised p-1 shadow-xl">
          <button onClick={create} className="flex w-full items-center gap-2 rounded-md px-3 py-2 text-left text-sm font-semibold hover:bg-line"><Plus size={16} /> New playlist…</button>
          {ctx.playlists.map((p) => {
            const has = p.song_ids.includes(song.id)
            return (
              <button key={p.id} disabled={has} onClick={() => { ctx.addToPlaylist(p.id, song.id); setOpen(false) }} className="flex w-full items-center justify-between gap-2 rounded-md px-3 py-2 text-left text-sm hover:bg-line disabled:opacity-60">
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
