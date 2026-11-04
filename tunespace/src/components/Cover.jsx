import { useEffect, useState } from 'react'
import { Music2 } from 'lucide-react'
import { mediaUrl } from '../api'

// Shows the movie / album picture when there is one, otherwise a colourful placeholder.
export default function Cover({ hue = 260, className = '', round = false, src }) {
  const [bad, setBad] = useState(false)
  useEffect(() => { setBad(false) }, [src])
  const shape = round ? 'rounded-full' : 'rounded-lg'
  if (src && !bad) {
    return <img src={src.startsWith('blob:') ? src : mediaUrl(src)} alt="" loading="lazy" onError={() => setBad(true)} className={`shrink-0 object-cover ${shape} ${className}`} />
  }
  return (
    <div
      className={`grid place-items-center shrink-0 text-white/70 ${shape} ${className}`}
      style={{ background: `linear-gradient(135deg, hsl(${hue} 70% 58%), hsl(${(hue + 55) % 360} 65% 28%))` }}
    >
      <Music2 className="w-1/3 h-1/3" />
    </div>
  )
}
