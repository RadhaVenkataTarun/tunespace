import { NavLink } from 'react-router-dom'
import { Home, Library, Disc3, Mic2, ListMusic, Heart, Clock, Settings, AudioLines } from 'lucide-react'

export const nav = [
  { to: '/', label: 'Home', icon: Home },
  { to: '/library', label: 'My Library', icon: Library },
  { to: '/albums', label: 'Albums', icon: Disc3 },
  { to: '/artists', label: 'Artists', icon: Mic2 },
  { to: '/playlists', label: 'Playlists', icon: ListMusic },
  { to: '/favourites', label: 'Favourites', icon: Heart },
  { to: '/recent', label: 'Recently Played', icon: Clock },
  { to: '/settings', label: 'Settings', icon: Settings },
]

export default function Sidebar() {
  return (
    <aside className="hidden md:flex w-64 shrink-0 flex-col gap-6 bg-surface border-r border-line p-5">
      <div className="flex items-center gap-2 px-2 pt-1 text-xl font-extrabold tracking-tight">
        <span className="grid place-items-center w-9 h-9 rounded-xl bg-accent text-bg"><AudioLines size={20} /></span>
        TuneSpace
      </div>
      <nav className="flex flex-col gap-1">
        {nav.map(({ to, label, icon: Icon }) => (
          <NavLink
            key={to}
            to={to}
            end={to === '/'}
            className={({ isActive }) =>
              `flex items-center gap-3 rounded-lg px-3 py-2.5 font-semibold transition-colors ${
                isActive ? 'bg-raised text-ink' : 'text-mute hover:text-ink hover:bg-raised/60'
              }`
            }
          >
            <Icon size={20} /> {label}
          </NavLink>
        ))}
      </nav>
    </aside>
  )
}
