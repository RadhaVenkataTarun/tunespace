import { Search, X } from 'lucide-react'
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom'

// Search box at the top of every page. Typing opens the results page; the address keeps the search text.
export default function SearchBar() {
  const nav = useNavigate()
  const { pathname } = useLocation()
  const [params] = useSearchParams()
  const onSearch = pathname === '/search'
  const q = onSearch ? params.get('q') ?? '' : ''

  const change = (v) => nav(v ? `/search?q=${encodeURIComponent(v)}` : '/search', { replace: onSearch })
  return (
    <div className="sticky top-0 z-20 -mx-4 md:-mx-8 mb-4 bg-bg/90 px-4 md:px-8 pb-3 pt-1 backdrop-blur">
      <label className="flex max-w-xl items-center gap-3 rounded-full bg-raised px-4 py-3 focus-within:ring-2 focus-within:ring-accent">
        <Search size={20} className="shrink-0 text-mute" />
        <input
          type="search" value={q} onChange={(e) => change(e.target.value)} onKeyDown={(e) => e.key === 'Escape' && change('')}
          placeholder="Search songs, movies, singers" aria-label="Search" autoComplete="off" spellCheck={false}
          className="w-full bg-transparent outline-none placeholder:text-mute [&::-webkit-search-cancel-button]:hidden"
        />
        {q && <button onClick={() => change('')} aria-label="Clear search" className="text-mute hover:text-ink"><X size={18} /></button>}
      </label>
    </div>
  )
}
