import { useEffect, useMemo, useRef, useState } from 'react'
import { Pencil, RefreshCw } from 'lucide-react'
import { parseLrc, lineAt, loadLyrics, saveLyrics, lyricsOnDevice } from '../lyrics'

// The song's lyrics. Synced lyrics follow the song: the line being sung is bright and stays in view; tap a line to jump.
export default function Lyrics({ ctx, song, className = '', big = false }) {
  const [data, setData] = useState(() => lyricsOnDevice(song.id))
  const [loading, setLoading] = useState(false)
  const [editing, setEditing] = useState(false)
  const [text, setText] = useState('')
  const box = useRef(null)
  const userScroll = useRef(0)

  useEffect(() => {
    let gone = false
    setData(lyricsOnDevice(song.id)); setEditing(false)
    if (!song.remote) return
    setLoading(true)
    loadLyrics(song.id).then((d) => { if (!gone) { setData(d); setLoading(false) } })
    return () => { gone = true }
  }, [song.id])

  const lines = useMemo(() => parseLrc(data?.synced), [data?.synced])
  const now = lines.length ? lineAt(lines, ctx.time || 0) : -1
  useEffect(() => { // keep the sung line in view, unless you scrolled yourself in the last few seconds
    if (now < 0 || Date.now() - userScroll.current < 4000) return
    const el = box.current?.querySelector(`[data-line="${now}"]`)
    if (el && box.current) box.current.scrollTo({ top: el.offsetTop - box.current.clientHeight / 2 + el.clientHeight / 2, behavior: 'smooth' })
  }, [now])

  const again = async () => { setLoading(true); setData(await loadLyrics(song.id, true)); setLoading(false) }
  const startEdit = () => { setText(data?.synced || data?.plain || ''); setEditing(true) }
  const save = async () => {
    try { setData(await saveLyrics(song.id, text)); setEditing(false) } catch (e) { ctx.say?.(`Could not save the lyrics: ${e.message}`) }
  }
  const size = big ? 'text-2xl' : 'text-lg'

  if (editing) {
    return (
      <div className={className}>
        <textarea value={text} onChange={(e) => setText(e.target.value)} rows={big ? 14 : 10} autoFocus
          placeholder={'Paste or type the lyrics.\nTo follow along, start lines with a time, like:\n[00:12.50] first line'}
          className="w-full rounded-lg border border-line bg-bg p-3 font-mono text-sm outline-none focus:border-accent" />
        <div className="mt-2 flex gap-2">
          <button onClick={save} className="rounded-full bg-accent px-4 py-2 text-sm font-bold text-bg">Save</button>
          <button onClick={() => setEditing(false)} className="rounded-full border border-line px-4 py-2 text-sm font-semibold">Cancel</button>
        </div>
      </div>
    )
  }

  const tools = (
    <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-mute">
      {data?.source === 'lrclib' && <span>Lyrics from LRCLIB</span>}
      {data?.source === 'you' && <span>Lyrics added by you</span>}
      {ctx.online !== false && <button onClick={startEdit} className="inline-flex items-center gap-1 font-semibold hover:text-ink"><Pencil size={12} /> {data?.plain ? 'Edit' : 'Add lyrics'}</button>}
      {ctx.online !== false && data?.source !== 'you' && <button onClick={again} className="inline-flex items-center gap-1 font-semibold hover:text-ink"><RefreshCw size={12} /> Look again</button>}
    </div>
  )

  if (loading && !data) return <div className={className}><p className="text-mute">Looking for lyrics…</p></div>
  if (!data?.plain) {
    return (
      <div className={className}>
        <p className="text-mute">{data?.source === 'error' ? 'Lyrics could not be loaded right now.' : 'No lyrics found for this song.'}</p>
        {tools}
      </div>
    )
  }
  return (
    <div className={className}>
      <div ref={box} onWheel={() => { userScroll.current = Date.now() }} onTouchMove={() => { userScroll.current = Date.now() }}
        className={`overflow-y-auto overscroll-contain ${big ? 'min-h-0 flex-1' : 'max-h-72'}`}>
        {lines.length ? lines.map((l, i) => (
          <button key={i} data-line={i} onClick={() => ctx.seek(l.t)}
            className={`block w-full py-1 text-left font-bold leading-snug transition-colors ${size} ${i === now ? 'text-ink' : i < now ? 'text-mute/70' : 'text-mute'}`}>
            {l.line || '♪'}
          </button>
        )) : <p className={`whitespace-pre-line font-semibold leading-relaxed text-mute ${big ? 'text-xl' : ''}`}>{data.plain}</p>}
      </div>
      {tools}
    </div>
  )
}
