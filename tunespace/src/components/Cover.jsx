import { useEffect, useState } from 'react'
import { Music2 } from 'lucide-react'
import { mediaUrl } from '../api'
import { coverFromPhone } from '../songCache'

// Shows the movie / album picture when there is one, otherwise a colourful placeholder.
// Without internet the picture comes from the copy kept on this phone (for songs kept or downloaded there).
export default function Cover({ hue = 260, className = '', round = false, src }) {
  const [bad, setBad] = useState(false)
  const [phone, setPhone] = useState(null)
  useEffect(() => { setBad(false); setPhone(null) }, [src])
  const failed = () => {
    setBad(true)
    if (src && !src.startsWith('blob:')) coverFromPhone(src).then((u) => { if (u) setPhone(u) })
  }
  const shape = round ? 'rounded-full' : 'rounded-lg'
  const show = phone || (src && !bad ? (src.startsWith('blob:') ? src : mediaUrl(src)) : null)
  if (show) {
    return <img src={show} alt="" loading="lazy" onError={phone ? () => setPhone(null) : failed} className={`shrink-0 object-cover ${shape} ${className}`} />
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
