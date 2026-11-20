import { useEffect, useRef, useState } from 'react'
import { Moon, Check } from 'lucide-react'
import { useBackStep } from '../backstep'

const MINUTES = [5, 10, 15, 30, 45, 60, 90]
const clock = (s) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`

// Sleep timer: off until you choose a time. Stops the music once, then turns itself off.
export default function SleepTimer({ ctx, size = 20, className = '', up = false }) {
  const { sleep, sleepLeft, setSleep } = ctx
  const [open, setOpen] = useState(false)
  useBackStep(open, () => setOpen(false))
  const ref = useRef(null)
  useEffect(() => {
    if (!open) return
    const close = (e) => { if (!ref.current?.contains(e.target)) setOpen(false) }
    document.addEventListener('pointerdown', close)
    return () => document.removeEventListener('pointerdown', close)
  }, [open])

  const label = sleep?.mode === 'time' ? clock(sleepLeft ?? 0) : sleep?.mode === 'song' ? 'End of song' : ''
  const item = 'flex w-full items-center justify-between gap-3 rounded-md px-3 py-2 text-left text-sm hover:bg-line'
  const pick = (v) => { setSleep(v); setOpen(false) }

  return (
    <div ref={ref} className={`relative ${className}`}>
      <button
        onClick={() => setOpen(!open)} aria-expanded={open}
        aria-label={sleep ? `Sleep timer on: ${label}` : 'Sleep timer'} title={sleep ? `Sleep timer: ${label}` : 'Sleep timer'}
        className={`flex items-center gap-1 p-2 ${sleep ? 'text-accent' : 'text-mute hover:text-ink'}`}
      >
        <Moon size={size} fill={sleep ? 'currentColor' : 'none'} />
        {sleep && <span className="text-xs font-semibold tabular-nums">{label}</span>}
      </button>
      {open && (
        <div role="menu" className={`absolute right-0 z-50 w-56 rounded-lg border border-line bg-raised p-1 shadow-xl ${up ? 'bottom-full mb-2' : 'top-full mt-1'}`}>
          <p className="px-3 pt-2 pb-1 text-xs font-semibold uppercase tracking-wide text-mute">Stop the music</p>
          {MINUTES.map((m) => <button key={m} onClick={() => pick(m)} className={item}>In {m} minutes</button>)}
          <button onClick={() => pick('song')} className={item}>
            At the end of this song {sleep?.mode === 'song' && <Check size={16} className="text-accent" />}
          </button>
          {sleep && <button onClick={() => pick(null)} className={`${item} font-semibold text-accent`}>Turn off the timer</button>}
        </div>
      )}
    </div>
  )
}
