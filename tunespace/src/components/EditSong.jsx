import { useEffect, useState } from 'react'
import { ImagePlus, X } from 'lucide-react'
import Cover from './Cover'
import { useBackStep } from '../backstep'

// Shrinks the chosen picture in the browser so uploads stay small and fast.
export async function resize(file, max = 600) {
  const bmp = await createImageBitmap(file)
  const k = Math.min(1, max / Math.max(bmp.width, bmp.height))
  const canvas = document.createElement('canvas')
  canvas.width = Math.round(bmp.width * k)
  canvas.height = Math.round(bmp.height * k)
  canvas.getContext('2d').drawImage(bmp, 0, 0, canvas.width, canvas.height)
  return new Promise((res, rej) => canvas.toBlob((b) => (b ? res(b) : rej(new Error('Could not read this picture.'))), 'image/jpeg', 0.85))
}

export default function EditSong({ ctx }) {
  const s = ctx.editing
  const [f, setF] = useState({ title: s.title, artist: s.artist, album: s.album, genre: s.genre })
  const [file, setFile] = useState(null)
  const [preview, setPreview] = useState(null)
  const [wholeAlbum, setWholeAlbum] = useState(true)
  const [busy, setBusy] = useState(false)
  useBackStep(true, () => ctx.setEditing(null)) // back closes the edit window
  const [error, setError] = useState('')
  const close = () => ctx.setEditing(null)

  useEffect(() => {
    const esc = (e) => e.key === 'Escape' && close()
    window.addEventListener('keydown', esc)
    return () => window.removeEventListener('keydown', esc)
  }, [])
  useEffect(() => () => preview && URL.revokeObjectURL(preview), [preview])

  const pick = (e) => {
    const picked = e.target.files[0]
    if (!picked) return
    setFile(picked); setPreview(URL.createObjectURL(picked))
  }
  const save = async (e) => {
    e.preventDefault()
    setBusy(true); setError('')
    try {
      const fields = { title: f.title.trim() || s.title, artist: f.artist.trim() || 'Unknown artist', album: f.album.trim() || 'Unknown album', genre: f.genre.trim() || 'Unknown' }
      await ctx.saveSong(s.id, fields, file ? await resize(file) : null, wholeAlbum)
      close()
    } catch (err) { setError(err.message) }
    setBusy(false)
  }
  const field = (key, label) => (
    <label className="block text-sm font-semibold">
      {label}
      <input value={f[key]} onChange={(e) => setF({ ...f, [key]: e.target.value })} maxLength={200} className="mt-1 w-full rounded-lg bg-raised px-3 py-2.5 font-normal outline-none focus:ring-2 focus:ring-accent" />
    </label>
  )
  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-black/60 p-4" onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <form onSubmit={save} role="dialog" aria-label="Edit song" className="w-full max-w-md max-h-[90dvh] overflow-y-auto rounded-2xl border border-line bg-surface p-6 flex flex-col gap-4">
        <div className="flex items-center justify-between">
          <h2 className="text-xl font-bold">Edit song</h2>
          <button type="button" onClick={close} aria-label="Close" className="p-2 text-mute hover:text-ink"><X size={18} /></button>
        </div>
        <div className="flex items-center gap-4">
          <Cover hue={s.hue} src={preview || s.cover} className="w-24 h-24" />
          <div className="flex flex-col items-start gap-2">
            <label className="inline-flex cursor-pointer items-center gap-2 rounded-full border border-line px-4 py-2 text-sm font-semibold hover:bg-raised">
              <ImagePlus size={16} /> Choose picture
              <input type="file" accept="image/jpeg,image/png,image/webp" hidden onChange={pick} />
            </label>
            {s.cover && !file && (
              <button type="button" onClick={async () => { await ctx.removeCover(s.id); close() }} className="text-sm text-mute underline hover:text-ink">Remove picture</button>
            )}
          </div>
        </div>
        {file && (
          <label className="flex items-start gap-2 text-sm">
            <input type="checkbox" checked={wholeAlbum} onChange={(e) => setWholeAlbum(e.target.checked)} className="mt-1 accent-[var(--color-accent)]" />
            Use this picture for every song in the album “{f.album || 'Unknown album'}” (the movie)
          </label>
        )}
        {field('title', 'Title')}
        {field('artist', 'Artist or singer')}
        {field('album', 'Album or movie')}
        {field('genre', 'Genre')}
        {error && <p role="alert" className="text-sm text-red-300">{error}</p>}
        <div className="flex justify-end gap-2">
          <button type="button" onClick={close} className="px-4 py-2 text-mute hover:text-ink">Cancel</button>
          <button disabled={busy} className="rounded-full bg-accent text-bg px-6 py-2 font-bold disabled:opacity-60">{busy ? 'Saving…' : 'Save'}</button>
        </div>
      </form>
    </div>
  )
}
