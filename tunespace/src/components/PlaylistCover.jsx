import { Heart, ListMusic } from 'lucide-react'
import Cover from './Cover'
import { API_ORIGIN } from '../api'

// Different pictures among a list of songs, in order.
export const picturesOf = (list) => [...new Set(list.map((s) => s.cover).filter(Boolean))]

// A playlist's picture: four song pictures in a square when it has four different ones, otherwise the first song's.
// `liked` draws the Liked Songs tile.
export default function PlaylistCover({ songs = [], liked = false, custom = null, className = '' }) {
  if (custom) return <Cover src={custom.startsWith('/') ? API_ORIGIN + custom : custom} className={`rounded-md! ${className}`} /> // your own picture
  if (liked) {
    return (
      <div className={`grid shrink-0 place-items-center rounded-md ${className}`} style={{ background: 'linear-gradient(135deg, #4f35d8, #9d8cff 55%, #b9efe6)' }}>
        <Heart className="h-2/5 w-2/5 text-white" fill="currentColor" />
      </div>
    )
  }
  const pics = picturesOf(songs)
  if (pics.length >= 4) {
    return (
      <div className={`grid shrink-0 grid-cols-2 grid-rows-2 overflow-hidden rounded-md ${className}`}>
        {pics.slice(0, 4).map((p) => <Cover key={p} src={p} className="h-full w-full rounded-none!" />)}
      </div>
    )
  }
  if (songs.length) return <Cover hue={songs[0].hue} src={pics[0]} className={`rounded-md! ${className}`} />
  return <div className={`grid shrink-0 place-items-center rounded-md bg-raised text-mute ${className}`}><ListMusic className="h-2/5 w-2/5" /></div>
}
