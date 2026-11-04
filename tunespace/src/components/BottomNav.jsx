import { NavLink } from 'react-router-dom'
import { nav } from './Sidebar'

const mobile = ['/', '/library', '/playlists', '/favourites', '/settings']

export default function BottomNav() {
  return (
    <nav className="md:hidden fixed bottom-0 inset-x-0 z-30 flex bg-surface/95 backdrop-blur border-t border-line pb-[env(safe-area-inset-bottom)]">
      {nav.filter((n) => mobile.includes(n.to)).map(({ to, label, icon: Icon }) => (
        <NavLink
          key={to}
          to={to}
          end={to === '/'}
          className={({ isActive }) =>
            `flex-1 flex flex-col items-center gap-0.5 py-2 text-[11px] font-semibold ${isActive ? 'text-accent' : 'text-mute'}`
          }
        >
          <Icon size={22} />
          {label.replace('My ', '')}
        </NavLink>
      ))}
    </nav>
  )
}
