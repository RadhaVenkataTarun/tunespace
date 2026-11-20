import { useState } from 'react'
import { X, ListPlus, ListStart, ListEnd, ArrowDownCircle, Pencil, Trash2, Plus } from 'lucide-react'
import { api } from '../api'
import { useSelection } from '../selection'

// The bar shown while songs are selected: act on all of them at once.
export default function SelectionBar({ ctx }) {
  const sel = useSelection()
  const [panel, setPanel] = useState(null) // null | 'playlist' | 'edit'
  const [busy, setBusy] = useState(false)
  const [fields, setFields] = useState({ artist: '', album: '', genre: '' })
  if (!sel.on) return null
  const byId = new Map(ctx.songs.map((s) => [s.id, s]))
  const chosen = [...sel.ids].map((id) => byId.get(id)).filter(Boolean)
  const n = chosen.length
  const done = (msg) => { setPanel(null); setBusy(false); sel.clear(); if (msg) ctx.say?.(msg) }
  const needNet = () => { if (ctx.online) return false; ctx.say?.('That needs an internet connection.'); return true }

  const toPlaylist = async (p) => {
    setBusy(true)
    let added = 0
    for (const s of chosen) if (!p.song_ids.includes(s.id)) { await ctx.addToPlaylist(p.id, s.id); added++ }
    done(`Added ${added} song${added === 1 ? '' : 's'} to “${p.name}”`)
  }
  const newPlaylist = async () => {
    if (needNet()) return
    const name = window.prompt('Name for the new playlist')
    if (!name?.trim()) return
    const p = await ctx.createPlaylist(name.trim())
    if (p) await toPlaylist({ ...p, song_ids: [] })
  }
  const edit = async () => {
    if (needNet()) return
    const change = Object.fromEntries(Object.entries(fields).map(([k, v]) => [k, v.trim()]).filter(([, v]) => v))
    if (!Object.keys(change).length) return setPanel(null)
    setBusy(true)
    try {
      for (const s of chosen) await api.patch(`/songs/${s.id}`, change)
      await ctx.refreshSongs()
      setFields({ artist: '', album: '', genre: '' })
      done(`Updated ${n} song${n === 1 ? '' : 's'}`)
    } catch (e) { setBusy(false); ctx.say?.(`Could not update: ${e.message}`) }
  }
  const remove = async () => {
    if (needNet()) return
    if (!window.confirm(`Delete ${n} song${n === 1 ? '' : 's'} permanently?`)) return
    setBusy(true)
    for (const s of chosen) await ctx.deleteSong(s.id)
    done(`Deleted ${n} song${n === 1 ? '' : 's'}`)
  }

  const act = 'flex shrink-0 flex-col items-center gap-0.5 rounded-lg px-2.5 py-1.5 text-[11px] font-semibold hover:bg-line disabled:opacity-40 md:flex-row md:gap-2 md:text-sm'
  const input = 'w-full rounded-lg border border-line bg-bg px-3 py-2 text-sm outline-none focus:border-accent'
  return (
    <div className="fixed z-40 inset-x-2 bottom-[calc(8.6rem+env(safe-area-inset-bottom))] md:bottom-28 md:left-80 md:right-6 rounded-xl border border-line bg-raised shadow-2xl">
      {panel === 'playlist' && (
        <div className="max-h-64 overflow-y-auto border-b border-line p-2">
          <button onClick={newPlaylist} disabled={busy} className="flex w-full items-center gap-2 rounded-md px-3 py-2 text-left text-sm font-semibold hover:bg-line"><Plus size={16} /> New playlist…</button>
          {ctx.playlists.map((p) => (
            <button key={p.id} onClick={() => toPlaylist(p)} disabled={busy} className="block w-full truncate rounded-md px-3 py-2 text-left text-sm hover:bg-line">{p.name}</button>
          ))}
        </div>
      )}
      {panel === 'edit' && (
        <div className="grid gap-2 border-b border-line p-3 md:grid-cols-3">
          <p className="text-sm text-mute md:col-span-3">Change for all {n} songs. Leave a box empty to keep each song’s own value.</p>
          <input className={input} placeholder="Singer(s)" value={fields.artist} onChange={(e) => setFields({ ...fields, artist: e.target.value })} />
          <input className={input} placeholder="Movie / album" value={fields.album} onChange={(e) => setFields({ ...fields, album: e.target.value })} />
          <input className={input} placeholder="Genre" value={fields.genre} onChange={(e) => setFields({ ...fields, genre: e.target.value })} />
          <div className="flex gap-2 md:col-span-3">
            <button onClick={edit} disabled={busy} className="rounded-full bg-accent px-4 py-2 text-sm font-bold text-bg disabled:opacity-60">{busy ? 'Saving…' : 'Save'}</button>
            <button onClick={() => setPanel(null)} className="rounded-full border border-line px-4 py-2 text-sm font-semibold">Cancel</button>
          </div>
        </div>
      )}
      <div className="flex items-center gap-1 p-1.5">
        <button onClick={sel.clear} aria-label="Stop selecting" className="shrink-0 rounded-full p-2 hover:bg-line"><X size={20} /></button>
        <span className="shrink-0 px-1 text-sm font-bold">{n} selected</span>
        <div className="ml-auto flex min-w-0 gap-0.5 overflow-x-auto">
          <button disabled={!n || busy} onClick={() => setPanel(panel === 'playlist' ? null : 'playlist')} className={act}><ListPlus size={20} /> Playlist</button>
          <button disabled={!n || busy} onClick={() => { ctx.playNext(chosen); done() }} className={act}><ListStart size={20} /> Play next</button>
          <button disabled={!n || busy} onClick={() => { ctx.addToQueue(chosen); done() }} className={act}><ListEnd size={20} /> Queue</button>
          {ctx.download && <button disabled={!n || busy} onClick={() => { ctx.download(chosen); done() }} className={act}><ArrowDownCircle size={20} /> Download</button>}
          <button disabled={!n || busy} onClick={() => setPanel(panel === 'edit' ? null : 'edit')} className={act}><Pencil size={20} /> Edit</button>
          <button disabled={!n || busy} onClick={remove} className={`${act} text-red-300`}><Trash2 size={20} /> Delete</button>
        </div>
      </div>
    </div>
  )
}
