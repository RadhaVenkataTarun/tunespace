import { useState } from 'react'
import { ChevronDown, ListMusic, Heart, Shuffle, Repeat, Repeat1, SkipBack, SkipForward, Play, Pause, MicVocal } from 'lucide-react'
import Lyrics from './Lyrics'
import Cover from './Cover'
import SleepTimer from './SleepTimer'
import { fmt } from '../data'

// Full screen player for phones (tap the small player to open it): big picture, seek bar, shuffle, repeat, favourite.
export default function NowPlaying({ ctx }) {
  const { current: s, playing, favs, toggleFav, time, duration, shuffle, repeat, buffering } = ctx
  const dur = duration || s.dur
  const fav = favs.has(s.id)
  const RepeatIcon = repeat === 'one' ? Repeat1 : Repeat
  const side = (active) => `p-3 ${active ? 'text-accent' : 'text-mute'}`
  const [words, setWords] = useState(false) // show the lyrics instead of the picture
  return (
    <div role="dialog" aria-label="Now playing" className="md:hidden fixed inset-0 z-40 flex flex-col bg-bg px-6 pt-[max(1rem,env(safe-area-inset-top))] pb-[max(1.5rem,env(safe-area-inset-bottom))]">
      <div className="flex items-center justify-between">
        <button onClick={() => ctx.setNowOpen(false)} aria-label="Close the full screen player" className="-ml-2 p-2"><ChevronDown size={28} /></button>
        <p className="text-sm font-semibold text-mute">Now playing</p>
        <div className="-mr-2 flex items-center">
          <button onClick={() => setWords(!words)} aria-pressed={words} aria-label={words ? 'Show the picture' : 'Show the lyrics'} className={`p-2 ${words ? 'text-accent' : ''}`}><MicVocal size={22} /></button>
          <SleepTimer ctx={ctx} size={22} />
          <button onClick={() => { ctx.setNowOpen(false); ctx.setQueueOpen(true) }} aria-label="Show the queue" className="p-2"><ListMusic size={24} /></button>
        </div>
      </div>

      {words ? (
        <Lyrics ctx={ctx} song={s} big className="flex min-h-0 flex-1 flex-col py-4" />
      ) : (
        <div className="flex min-h-0 flex-1 items-center justify-center py-4">
          <Cover hue={s.hue} src={s.cover} className="aspect-square w-full max-w-[min(100%,42vh)] shadow-2xl" />
        </div>
      )}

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
