import { X, Trash2, ChevronUp, ChevronDown } from 'lucide-react'
import Cover from './Cover'
import Tip from './Tip'
import { useBackStep } from '../backstep'

// The queue: the song playing now, the songs you queued (in your order), then the rest of the list.
export default function QueuePanel({ ctx }) {
  const { queue, index, jump, removeAt, clearUpcoming, clearQueued, moveQueued, setQueueOpen, repeat } = ctx
  useBackStep(true, () => setQueueOpen(false)) // back closes the queue
  const cur = queue[index]
  let end = index + 1
  while (end < queue.length && queue[end].queued) end++
  const mine = queue.slice(index + 1, end).map((s, n) => ({ s, i: index + 1 + n }))
  let rest = queue.slice(end).map((s, n) => ({ s, i: end + n }))
  if (repeat === 'all') rest = [...rest, ...queue.slice(0, index).map((s, n) => ({ s, i: n }))] // wraps around

  const Row = ({ s, i, children }) => (
    <li className={`flex items-center gap-2 rounded-lg p-2 ${i === index ? 'bg-raised' : 'hover:bg-raised/60'}`}>
      <button onClick={() => i !== index && jump(i)} className="flex flex-1 min-w-0 items-center gap-3 text-left">
        <Cover hue={s.hue} src={s.cover} className="w-10 h-10 shrink-0" />
        <span className="min-w-0">
          <span className={`block truncate font-semibold ${i === index ? 'text-accent' : ''}`}>{s.title}</span>
          <span className="block truncate text-sm text-mute">{s.artist}</span>
        </span>
      </button>
      {children}
    </li>
  )
  const remove = (s, i) => (
    <button onClick={() => removeAt(i)} aria-label={`Remove ${s.title} from the queue`} className="p-2 text-mute hover:text-ink"><X size={16} /></button>
  )
  const heading = 'mt-5 mb-1 flex items-center justify-between text-sm font-bold text-mute'
  const small = 'rounded-full px-3 py-1 text-xs font-semibold text-mute hover:text-ink hover:bg-raised'

  return (
    <aside className="fixed z-10 right-0 top-0 bottom-52 md:bottom-24 w-full sm:w-96 overflow-y-auto bg-surface border-l border-line p-4">
      <div className="flex items-center justify-between">
        <h2 className="text-xl font-bold">Queue</h2>
        <Tip label="Close queue"><button onClick={() => setQueueOpen(false)} aria-label="Close queue" className="p-2 text-mute hover:text-ink"><X size={18} /></button></Tip>
      </div>

      {!cur && <p className="mt-4 text-mute">Nothing playing. Play a song, or use “Add to queue” from a song’s ⋯ menu.</p>}

      {cur && (
        <>
          <p className={heading}>Now playing</p>
          <ul><Row s={cur} i={index} /></ul>

          <div className={heading}>
            <span>Next in queue{mine.length ? ` · ${mine.length}` : ''}</span>
            {!!mine.length && <button onClick={clearQueued} className={small}>Clear</button>}
          </div>
          {!mine.length && <p className="px-2 text-sm text-mute">Songs you add with “Play next” or “Add to queue” appear here and play in this order.</p>}
          <ul>
            {mine.map(({ s, i }, n) => (
              <Row key={s.qkey ?? `${s.id}-${i}`} s={s} i={i}>
                <button onClick={() => moveQueued(i, -1)} disabled={n === 0} aria-label={`Move ${s.title} up`} className="p-1.5 text-mute hover:text-ink disabled:opacity-30"><ChevronUp size={18} /></button>
                <button onClick={() => moveQueued(i, 1)} disabled={n === mine.length - 1} aria-label={`Move ${s.title} down`} className="p-1.5 text-mute hover:text-ink disabled:opacity-30"><ChevronDown size={18} /></button>
                {remove(s, i)}
              </Row>
            ))}
          </ul>

          {!!rest.length && (
            <>
              <div className={heading}>
                <span>Next up</span>
                <Tip label="Remove all upcoming songs"><button onClick={clearUpcoming} aria-label="Clear all upcoming songs" className={`${small} flex items-center gap-1`}><Trash2 size={14} /> Clear all</button></Tip>
              </div>
              <ul>{rest.map(({ s, i }) => <Row key={`${s.qkey ?? s.id}-${i}`} s={s} i={i}>{remove(s, i)}</Row>)}</ul>
            </>
          )}
        </>
      )}
    </aside>
  )
}
