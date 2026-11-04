import { useRef } from 'react'
import { Upload } from 'lucide-react'

export default function AddSongs({ ctx }) {
  const input = useRef(null)
  return (
    <div className="mb-6">
      <input
        ref={input} type="file" multiple hidden accept="audio/*,.mp3,.wav,.flac,.m4a,.ogg"
        onChange={(e) => { ctx.addFiles([...e.target.files]); e.target.value = '' }}
      />
      <button disabled={!!ctx.uploading} onClick={() => input.current.click()} className="inline-flex disabled:opacity-60 items-center gap-2 rounded-full bg-accent text-bg px-5 py-2.5 font-bold hover:scale-[1.02] transition-transform">
        <Upload size={18} /> {ctx.uploading ? `Uploading ${ctx.uploading.done} of ${ctx.uploading.total}…` : 'Add songs from this device'}
      </button>
      <p className="mt-2 text-sm text-mute">Songs are saved on your TuneSpace server. MP3, WAV, FLAC, M4A, OGG and AAC up to 100 MB each.</p>
    </div>
  )
}
