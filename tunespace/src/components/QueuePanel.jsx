import { X, Trash2 } from 'lucide-react'
import Cover from './Cover'
import Tip from './Tip'

export default function QueuePanel({ ctx }) {
  const { queue, index, jump, removeAt, clearUpcoming, setQueueOpen } = ctx
  return (
    <aside className="fixed z-10 right-0 top-0 bottom-52 md:bottom-24 w-full sm:w-96 overflow-y-auto bg-surface border-l border-line p-4">
      <div className="flex items-center justify-between mb-4">
        <h2 className="text-xl font-bold">Queue</h2>
        <div className="flex gap-1">
          <Tip label="Clear upcoming songs"><button onClick={clearUpcoming} aria-label="Clear upcoming" className="p-2 text-mute hover:text-ink"><Trash2 size={18} /></button></Tip>
          <Tip label="Close queue"><button onClick={() => setQueueOpen(false)} aria-label="Close queue" className="p-2 text-mute hover:text-ink"><X size={18} /></button></Tip>
        </div>
      </div>
      {!queue.length && <p className="text-mute">Nothing queued. Play a song and the rest of its list appears here.</p>}
      <ul>
        {queue.map((s, i) => (
          <li key={`${s.id}-${i}`} className={`flex items-center gap-3 rounded-lg p-2 ${i === index ? 'bg-raised' : 'hover:bg-raised/60'}`}>
            <button onClick={() => jump(i)} className="flex flex-1 min-w-0 items-center gap-3 text-left">
              <Cover hue={s.hue} src={s.cover} className="w-10 h-10" />
              <span className="min-w-0">
                <span className={`block truncate font-semibold ${i === index ? 'text-accent' : ''}`}>{s.title}</span>
                <span className="block truncate text-sm text-mute">{s.artist}</span>
              </span>
            </button>
            {i !== index && <button onClick={() => removeAt(i)} aria-label={`Remove ${s.title}`} className="p-2 text-mute hover:text-ink"><X size={16} /></button>}
          </li>
        ))}
      </ul>
    </aside>
  )
}
