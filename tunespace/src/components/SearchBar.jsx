import { useEffect, useRef, useState } from 'react'
import { Search, X } from 'lucide-react'
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom'

// The light around a search box plays once per app opening: the first time any search box is tapped.
let glowUsed = false
export const resetGlowForTests = () => { glowUsed = false }
export function useGlowOnce() {
  const [run, setRun] = useState(false)
  const timer = useRef(null)
  useEffect(() => () => clearTimeout(timer.current), [])
  const onFocus = () => {
    if (glowUsed) return
    glowUsed = true
    setRun(true)
    timer.current = setTimeout(() => setRun(false), 3000) // just after the 2.8 s light: back to the plain box
  }
  return { glowClass: run ? 'ts-glow ts-glow-run' : 'ts-glow', onFocus }
}

// Search box pinned at the top of every page. It sits OUTSIDE the scrolling area, so it never moves.
export default function SearchBar({ bare = false }) {
  const nav = useNavigate()
  const { pathname } = useLocation()
  const [params] = useSearchParams()
  const onSearch = pathname === '/search'
  const q = onSearch ? params.get('q') ?? '' : ''

  const { glowClass, onFocus } = useGlowOnce()
  const change = (v) => nav(v ? `/search?q=${encodeURIComponent(v)}` : '/search', { replace: onSearch })
  const box = (
      <label onFocus={onFocus} className={`${glowClass} flex max-w-xl items-center gap-3 rounded-full px-4 py-3`}>
        <Search size={20} className="shrink-0 text-mute" />
        <input
          id="app-search"
          type="search" value={q} onChange={(e) => change(e.target.value)} onKeyDown={(e) => e.key === 'Escape' && change('')}
          placeholder="Search songs, movies, singers" aria-label="Search" autoComplete="off" spellCheck={false}
          className="w-full bg-transparent outline-none placeholder:text-mute [&::-webkit-search-cancel-button]:hidden"
        />
        {q && <button onClick={() => change('')} aria-label="Clear search" className="text-mute hover:text-ink"><X size={18} /></button>}
      </label>
  )
  if (bare) return box
  return <div className="shrink-0 bg-bg px-4 md:px-8 pb-2 pt-[max(0.75rem,env(safe-area-inset-top))]">{box}</div>
}
