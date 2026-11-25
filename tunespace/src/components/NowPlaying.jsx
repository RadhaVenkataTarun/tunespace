import { useRef, useState } from 'react'
import { ChevronDown, ListMusic, Heart, Shuffle, Repeat, Repeat1, SkipBack, SkipForward, Play, Pause } from 'lucide-react'
import Cover from './Cover'
import { useBackStep } from '../backstep'
import SleepTimer from './SleepTimer'
import { fmt } from '../data'

// The big picture: swipe left for the next song, right for the previous one. It follows your finger; a short or
// mostly up-and-down drag springs back, a quick flick counts even when short.
function SwipeCover({ ctx, s }) {
  const box = useRef(null)
  const drag = useRef(null)
  const [dx, setDx] = useState(0)
  const [moving, setMoving] = useState(false) // animate (on release) or follow the finger
  const canPrev = ctx.index > 0 || ctx.repeat === 'all'
  const canNext = ctx.index < ctx.queue.length - 1 || ctx.repeat === 'all'
  const down = (e) => {
    drag.current = { x: e.clientX, y: e.clientY, t: Date.now(), axis: null, id: e.pointerId }
    setMoving(false)
  }
  const move = (e) => {
    const d = drag.current
    if (!d) return
    const x = e.clientX - d.x, y = e.clientY - d.y
    if (!d.axis && Math.max(Math.abs(x), Math.abs(y)) > 8) {
      d.axis = Math.abs(x) > Math.abs(y) ? 'x' : 'y'
      if (d.axis === 'x') { try { box.current?.setPointerCapture(d.id) } catch {} }
    }
    if (d.axis !== 'x') return
    const blocked = (x < 0 && !canNext) || (x > 0 && !canPrev)
    setDx(blocked ? x / 4 : x) // resists when there is no song that way
  }
  const up = (e) => {
    const d = drag.current
    drag.current = null
    if (!d || d.axis !== 'x') { setMoving(true); setDx(0); return }
    const x = e.clientX - d.x
    const fast = Math.abs(x) / Math.max(1, Date.now() - d.t) > 0.5 && Math.abs(x) > 30 // a flick
    const width = box.current?.offsetWidth || 300
    const go = (Math.abs(x) > width * 0.25 || fast) && (x < 0 ? canNext : canPrev)
    setMoving(true)
    if (!go) return setDx(0)
    setDx(x < 0 ? -width * 1.2 : width * 1.2) // slide out…
    setTimeout(() => {
      if (x < 0) ctx.next()
      else ctx.jump(ctx.index > 0 ? ctx.index - 1 : ctx.queue.length - 1) // straight to the previous song
      setMoving(false); setDx(x < 0 ? width * 0.6 : -width * 0.6) // …the new one comes in from the other side
      requestAnimationFrame(() => requestAnimationFrame(() => { setMoving(true); setDx(0) }))
    }, 160)
  }
  return (
    <div ref={box} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up}
      data-testid="swipe-cover" className="flex w-full max-w-[min(100%,42vh)] touch-pan-y select-none justify-center"
      style={{ transform: `translateX(${dx}px) rotate(${dx / 40}deg)`, opacity: 1 - Math.min(0.6, Math.abs(dx) / 600), transition: moving ? 'transform 180ms ease-out, opacity 180ms ease-out' : 'none' }}>
      <Cover hue={s.hue} src={s.cover} className="pointer-events-none aspect-square w-full shadow-2xl" />
    </div>
  )
}

// Full screen player for phones (tap the small player to open it): big picture, seek bar, shuffle, repeat, favourite.
export default function NowPlaying({ ctx }) {
  const { current: s, playing, favs, toggleFav, time, duration, shuffle, repeat, buffering } = ctx
  const dur = duration || s.dur
  const fav = favs.has(s.id)
  const RepeatIcon = repeat === 'one' ? Repeat1 : Repeat
  const side = (active) => `p-3 ${active ? 'text-accent' : 'text-mute'}`
  useBackStep(true, () => ctx.setNowOpen(false)) // back closes the full-screen player
  return (
    <div role="dialog" aria-label="Now playing" className="md:hidden fixed inset-0 z-40 flex flex-col bg-bg px-6 pt-[max(1rem,env(safe-area-inset-top))] pb-[max(1.5rem,env(safe-area-inset-bottom))]">
      <div className="flex items-center justify-between">
        <button onClick={() => ctx.setNowOpen(false)} aria-label="Close the full screen player" className="-ml-2 p-2"><ChevronDown size={28} /></button>
        <p className="text-sm font-semibold text-mute">Now playing</p>
        <div className="-mr-2 flex items-center">
          <SleepTimer ctx={ctx} size={22} />
          <button onClick={() => { ctx.setNowOpen(false); ctx.setQueueOpen(true) }} aria-label="Show the queue" className="p-2"><ListMusic size={24} /></button>
        </div>
      </div>

      <div className="flex min-h-0 flex-1 items-center justify-center overflow-hidden py-4">
        <SwipeCover ctx={ctx} s={s} />
      </div>

      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="truncate text-2xl font-extrabold">{s.title}</p>
          <p className="truncate text-mute">{s.artist}{buffering && playing && <span className="ml-2 text-xs text-accent">Buffering…</span>}</p>
        </div>
        <button onClick={() => toggleFav(s.id)} aria-label="Favourite" className="p-2">
          <Heart size={26} className={fav ? 'text-accent' : 'text-mute'} fill={fav ? 'currentColor' : 'none'} />
        </button>
      </div>

      <div className="mt-4">
        <input type="range" min="0" max={dur} step="1" value={Math.min(time, dur)} onChange={(e) => ctx.seek(+e.target.value)} aria-label="Seek" className="h-8 w-full" />
        <div className="flex justify-between text-xs tabular-nums text-mute"><span>{fmt(Math.floor(time))}</span><span>{fmt(Math.floor(dur))}</span></div>
      </div>

      <div className="mt-2 flex items-center justify-between">
        <button onClick={ctx.toggleShuffle} aria-label="Shuffle" aria-pressed={shuffle} className={side(shuffle)}><Shuffle size={24} /></button>
        <button onClick={ctx.prev} aria-label="Previous" className="p-3"><SkipBack size={30} fill="currentColor" /></button>
        <button onClick={ctx.toggle} aria-label={playing ? 'Pause' : 'Play'} className="grid h-16 w-16 place-items-center rounded-full bg-accent text-bg">
          {playing ? <Pause size={30} fill="currentColor" /> : <Play size={30} fill="currentColor" className="ml-1" />}
        </button>
        <button onClick={ctx.next} aria-label="Next" className="p-3"><SkipForward size={30} fill="currentColor" /></button>
        <button onClick={ctx.cycleRepeat} aria-label={`Repeat ${repeat}`} className={side(repeat !== 'off')}><RepeatIcon size={24} /></button>
      </div>
    </div>
  )
}
