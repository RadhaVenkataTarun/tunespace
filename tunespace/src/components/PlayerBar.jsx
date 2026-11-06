import { Play, Pause, SkipBack, SkipForward, Shuffle, Repeat, Repeat1, Volume2, Heart, ListMusic } from 'lucide-react'
import Cover from './Cover'
import Tip from './Tip'
import { fmt } from '../data'

export default function PlayerBar({ ctx }) {
  const { current: s, playing, favs, toggleFav, time, duration, volume, shuffle, repeat, queueOpen, queue, buffering } = ctx
  const dur = duration || s.dur
  const btn = 'p-2 text-mute hover:text-ink'
  const on = 'p-2 text-accent'
  const RepeatIcon = repeat === 'one' ? Repeat1 : Repeat
  const repeatLabel = { off: 'Repeat: off (click for all songs)', all: 'Repeat: all songs (click for one song)', one: 'Repeat: this song (click to turn off)' }[repeat]
  const fav = favs.has(s.id)
  return (
    <div className="fixed z-20 inset-x-0 bottom-[calc(3.6rem+env(safe-area-inset-bottom))] md:bottom-0 md:h-24 bg-raised md:bg-surface md:border-t border-line mx-2 md:mx-0 rounded-xl md:rounded-none px-3 md:px-5 py-2 flex items-center gap-4">
      <div className="flex items-center gap-3 md:w-1/4 min-w-0 flex-1 md:flex-none">
        <Cover hue={s.hue} src={s.cover} className="w-12 h-12 md:w-14 md:h-14" />
        <div className="min-w-0">
          <p className="truncate font-bold">{s.title}</p>
          <p className="truncate text-sm text-mute">{s.artist}{buffering && playing && <span className="ml-2 text-xs text-accent">Buffering…</span>}</p>
        </div>
        <Tip label={fav ? 'Remove from favourites' : 'Add to favourites'} className="hidden md:inline-flex">
          <button onClick={() => toggleFav(s.id)} aria-label="Favourite" className={btn}>
            <Heart size={18} className={fav ? 'text-accent' : ''} fill={fav ? 'currentColor' : 'none'} />
          </button>
        </Tip>
      </div>

      <div className="flex md:flex-col items-center md:flex-1 gap-1">
        <div className="flex items-center gap-1 md:gap-3">
          <Tip label={shuffle ? 'Shuffle: on (click to turn off)' : 'Shuffle: off (click to play in random order)'} className="hidden md:inline-flex">
            <button onClick={ctx.toggleShuffle} aria-label="Shuffle" aria-pressed={shuffle} className={shuffle ? on : btn}><Shuffle size={18} /></button>
          </Tip>
          <Tip label="Previous (restarts the song if it has played over 3 seconds)">
            <button onClick={ctx.prev} aria-label="Previous" className={btn}><SkipBack size={20} fill="currentColor" /></button>
          </Tip>
          <Tip label={playing ? 'Pause' : 'Play'}>
            <button onClick={ctx.toggle} aria-label={playing ? 'Pause' : 'Play'} className="grid place-items-center w-11 h-11 rounded-full bg-accent text-bg hover:scale-105 transition-transform">
              {playing ? <Pause size={20} fill="currentColor" /> : <Play size={20} fill="currentColor" className="ml-0.5" />}
            </button>
          </Tip>
          <Tip label="Next song">
            <button onClick={ctx.next} aria-label="Next" className={btn}><SkipForward size={20} fill="currentColor" /></button>
          </Tip>
          <Tip label={repeatLabel} className="hidden md:inline-flex">
            <button onClick={ctx.cycleRepeat} aria-label={`Repeat ${repeat}`} className={repeat !== 'off' ? on : btn}><RepeatIcon size={18} /></button>
          </Tip>
        </div>
        <div className="hidden md:flex items-center gap-2 w-full max-w-xl text-xs text-mute tabular-nums">
          <span className="w-9 text-right">{fmt(Math.floor(time))}</span>
          <input type="range" min="0" max={dur} step="1" value={Math.min(time, dur)} onChange={(e) => ctx.seek(+e.target.value)} aria-label="Seek" title="Drag to jump to a point in the song" className="flex-1" />
          <span className="w-9">{fmt(Math.floor(dur))}</span>
        </div>
      </div>

      <div className="flex md:w-1/4 items-center justify-end gap-2 text-mute">
        <Tip label={`${queueOpen ? 'Hide' : 'Show'} queue (${queue.length} song${queue.length === 1 ? '' : 's'})`}>
          <button onClick={() => ctx.setQueueOpen(!queueOpen)} aria-label="Queue" aria-pressed={queueOpen} className={queueOpen ? on : btn}><ListMusic size={20} /></button>
        </Tip>
        <Tip label={`Volume ${Math.round(volume * 100)}%`} className="hidden md:inline-flex items-center gap-2">
          <Volume2 size={18} />
          <input type="range" min="0" max="1" step="0.01" value={volume} onChange={(e) => ctx.setVolume(+e.target.value)} aria-label="Volume" className="w-28" />
        </Tip>
      </div>
      <div className="md:hidden absolute left-0 bottom-0 h-0.5 rounded-bl-xl bg-accent" style={{ width: `${(Math.min(time, dur) / (dur || 1)) * 100}%` }} />
    </div>
  )
}
