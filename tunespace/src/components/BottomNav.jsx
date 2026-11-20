import { useState } from 'react'
import { createPortal } from 'react-dom'
import { NavLink } from 'react-router-dom'
import { House, Search, LibraryBig, Plus, Settings } from 'lucide-react'
import CreateMenu from './CreateMenu'
import { useBackStep } from '../backstep'

const tabs = [
  { to: '/', label: 'Home', icon: House },
  { to: '/search', label: 'Search', icon: Search },
  { to: '/your-library', label: 'Your Library', icon: LibraryBig },
]

// Phone navigation at the bottom of the screen.
export default function BottomNav({ ctx }) {
  const [creating, setCreating] = useState(false)
  useBackStep(creating, () => setCreating(false))
  const item = 'flex-1 flex flex-col items-center gap-0.5 py-2 text-[11px] font-semibold'
  return (
    <>
      <nav className="md:hidden fixed bottom-0 inset-x-0 z-30 flex bg-gradient-to-t from-black via-black/95 to-black/80 pb-[env(safe-area-inset-bottom)]">
        {tabs.map(({ to, label, icon: Icon }) => (
          <NavLink key={to} to={to} end={to === '/'} className={({ isActive }) => `${item} ${isActive ? 'text-ink' : 'text-mute'}`}>
            {({ isActive }) => <><Icon size={24} strokeWidth={isActive ? 2.6 : 2} />{label}</>}
          </NavLink>
        ))}
        <button onClick={() => setCreating(true)} className={`${item} text-mute`}><Plus size={24} />Create</button>
        <NavLink to="/settings" className={({ isActive }) => `${item} ${isActive ? 'text-ink' : 'text-mute'}`}>
          {({ isActive }) => <><Settings size={24} strokeWidth={isActive ? 2.6 : 2} />Settings</>}
        </NavLink>
      </nav>
      {creating && createPortal(
        <div className="md:hidden fixed inset-0 z-50 flex flex-col justify-end bg-black/60" onPointerDown={(e) => { if (e.target === e.currentTarget) setCreating(false) }}>
          <div className="rounded-t-2xl bg-raised px-2 pt-2 pb-[calc(1rem+env(safe-area-inset-bottom))]">
            <div className="mx-auto mb-2 h-1 w-10 rounded-full bg-line" />
            <CreateMenu ctx={ctx} onDone={() => setCreating(false)} />
          </div>
        </div>,
        document.body,
      )}
    </>
  )
}
