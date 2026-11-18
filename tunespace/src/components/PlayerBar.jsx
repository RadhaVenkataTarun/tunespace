import { Play, Pause, SkipBack, SkipForward, Shuffle, Repeat, Repeat1, Volume2, Heart, ListMusic, PanelRight } from 'lucide-react'
import Cover from './Cover'
import Tip from './Tip'
import SleepTimer from './SleepTimer'
import { fmt } from '../data'

export default function PlayerBar({ ctx, sideOpen, onToggleSide }) {
  const { current: s, playing, favs, toggleFav, time, duration, volume, shuffle, repeat, queueOpen, queue, buffering } = ctx
  const dur = duration || s.dur
  const fav = favs.has(s.id)
  const btn = 'p-2 text-mute hover:text-ink'
  const on = 'p-2 text-accent'
  const RepeatIcon = repeat === 'one' ? Repeat1 : Repeat
  const repeatLabel = { off: 'Repeat: off (click for all songs)', all: 'Repeat: all songs (click for one song)', one: 'Repeat: this song (click to turn off)' }[repeat]
  const heart = <Heart size={18} className={fav ? 'text-accent' : ''} fill={fav ? 'currentColor' : 'none'} />
  const wait = buffering && playing && <span className="ml-2 text-xs text-accent">Buffering…</span>

  return (
    <>
      {/* ---------- Computer and tablet: full bar ---------- */}
      <div className="hidden md:flex fixed z-20 inset-x-0 bottom-0 h-24 items-center gap-4 border-t border-line bg-surface px-5">
        <div className="flex w-1/4 min-w-0 items-center gap-3">
          <Cover hue={s.hue} src={s.cover} className="w-14 h-14" />
          <div className="min-w-0">
            <p className="truncate font-bold">{s.title}</p>
            <p className="truncate text-sm text-mute">{s.artist}{wait}</p>
          </div>
          <Tip label={fav ? 'Remove from favourites' : 'Add to favourites'}>
            <button onClick={() => toggleFav(s.id)} aria-label="Favourite" className={btn}>{heart}</button>
          </Tip>
        </div>

        <div className="flex flex-1 flex-col items-center gap-1">
          <div className="flex items-center gap-3">
            <Tip label={shuffle ? 'Shuffle: on (click to turn off)' : 'Shuffle: off (click to play in random order)'}>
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
            <Tip label={repeatLabel}>
              <button onClick={ctx.cycleRepeat} aria-label={`Repeat ${repeat}`} className={repeat !== 'off' ? on : btn}><RepeatIcon size={18} /></button>
            </Tip>
          </div>
          <div className="flex w-full max-w-xl items-center gap-2 text-xs text-mute tabular-nums">
            <span className="w-9 text-right">{fmt(Math.floor(time))}</span>
            <input type="range" min="0" max={dur} step="1" value={Math.min(time, dur)} onChange={(e) => ctx.seek(+e.target.value)} aria-label="Seek" title="Drag to jump to a point in the song" className="flex-1" />
            <span className="w-9">{fmt(Math.floor(dur))}</span>
          </div>
        </div>

        <div className="flex w-1/4 items-center justify-end gap-2 text-mute">
          <SleepTimer ctx={ctx} up />
          {onToggleSide && (
            <button onClick={onToggleSide} aria-pressed={sideOpen} aria-label={sideOpen ? 'Hide the now playing panel' : 'Show the now playing panel'} title="Now playing panel"
              className={`hidden p-2 xl:inline-flex ${sideOpen ? 'text-accent' : 'text-mute hover:text-ink'}`}><PanelRight size={20} /></button>
          )}
          <Tip label={`${queueOpen ? 'Hide' : 'Show'} queue (${queue.length} song${queue.length === 1 ? '' : 's'})`}>
            <button onClick={() => ctx.setQueueOpen(!queueOpen)} aria-label="Queue" aria-pressed={queueOpen} className={queueOpen ? on : btn}><ListMusic size={20} /></button>
          </Tip>
          <Tip label={`Volume ${Math.round(volume * 100)}%`} className="inline-flex items-center gap-2">
            <Volume2 size={18} />
            <input type="range" min="0" max="1" step="0.01" value={volume} onChange={(e) => ctx.setVolume(+e.target.value)} aria-label="Volume" className="w-28" />
          </Tip>
        </div>
      </div>

      {/* ---------- Phone: small player with a seek bar. Tap the song to open the full screen player. ---------- */}
      <div className="md:hidden fixed z-20 inset-x-2 bottom-[calc(3.6rem+env(safe-area-inset-bottom))] rounded-xl bg-raised px-3 pb-1.5 pt-2 shadow-lg">
        <div className="flex items-center gap-2">
          <button onClick={() => ctx.setNowOpen(true)} aria-label="Open the full screen player" className="flex min-w-0 flex-1 items-center gap-3 text-left">
            <Cover hue={s.hue} src={s.cover} className="w-12 h-12" />
            <span className="min-w-0">
              <span className="block truncate font-bold">{s.title}</span>
              <span className="block truncate text-sm text-mute">{s.artist}{wait}</span>
            </span>
          </button>
          <button onClick={() => toggleFav(s.id)} aria-label="Favourite" className={btn}>{heart}</button>
          <button onClick={ctx.toggle} aria-label={playing ? 'Pause' : 'Play'} className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-accent text-bg">
            {playing ? <Pause size={20} fill="currentColor" /> : <Play size={20} fill="currentColor" className="ml-0.5" />}
          </button>
          <button onClick={ctx.next} aria-label="Next" className={btn}><SkipForward size={20} fill="currentColor" /></button>
        </div>
        <div className="flex items-center gap-2 text-[11px] text-mute tabular-nums">
          <span className="w-8 text-right">{fmt(Math.floor(time))}</span>
          <input type="range" min="0" max={dur} step="1" value={Math.min(time, dur)} onChange={(e) => ctx.seek(+e.target.value)} aria-label="Seek" className="h-6 min-w-0 flex-1" />
          <span className="w-8">{fmt(Math.floor(dur))}</span>
        </div>
      </div>
    </>
  )
}
