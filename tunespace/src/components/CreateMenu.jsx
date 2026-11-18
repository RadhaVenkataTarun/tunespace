import { useRef } from 'react'
import { useNavigate } from 'react-router-dom'
import { ListMusic, Upload } from 'lucide-react'

// The two things "Create" can make: a playlist, or new songs from this device.
export default function CreateMenu({ ctx, onDone = () => {} }) {
  const nav = useNavigate()
  const file = useRef(null)
  const playlist = async () => {
    const name = window.prompt('Name for the new playlist')
    onDone()
    if (!name?.trim()) return
    const p = await ctx.createPlaylist(name.trim())
    if (p) nav(`/playlists/${p.id}`)
  }
  const row = 'flex w-full items-center gap-4 rounded-lg p-3 text-left hover:bg-line active:bg-line'
  const icon = 'grid h-12 w-12 shrink-0 place-items-center rounded-full bg-raised'
  return (
    <div className="flex flex-col gap-1">
      <button onClick={playlist} className={row}>
        <span className={icon}><ListMusic size={22} /></span>
        <span><span className="block font-bold">Playlist</span><span className="block text-sm text-mute">Build a playlist from your songs</span></span>
      </button>
      <button onClick={() => file.current?.click()} className={row}>
        <span className={icon}><Upload size={22} /></span>
        <span><span className="block font-bold">Add songs</span><span className="block text-sm text-mute">Upload music from this device</span></span>
      </button>
      <input ref={file} type="file" multiple hidden accept="audio/*,.mp3,.wav,.flac,.m4a,.ogg"
        onChange={(e) => { ctx.addFiles([...e.target.files]); e.target.value = ''; onDone() }} />
    </div>
  )
}
