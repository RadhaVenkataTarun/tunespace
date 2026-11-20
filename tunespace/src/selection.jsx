import { createContext, useContext, useMemo, useState } from 'react'

// Selecting several songs at once (long-press a song, or "Select" on a computer). Shared by every song list,
// so the action bar at the bottom can act on all of them.
const Selection = createContext(null)
const none = { on: false, ids: new Set(), start() {}, toggle() {}, clear() {}, set() {} }

export function SelectionProvider({ children }) {
  const [on, setOn] = useState(false)
  const [ids, setIds] = useState(() => new Set())
  const value = useMemo(() => ({
    on, ids,
    start: (id) => { setOn(true); setIds(new Set(id == null ? [] : [id])) },
    toggle: (id) => setIds((old) => { const n = new Set(old); n.has(id) ? n.delete(id) : n.add(id); return n }),
    set: (list) => setIds(new Set(list)),
    clear: () => { setOn(false); setIds(new Set()) },
  }), [on, ids])
  return <Selection.Provider value={value}>{children}</Selection.Provider>
}

export const useSelection = () => useContext(Selection) || none
