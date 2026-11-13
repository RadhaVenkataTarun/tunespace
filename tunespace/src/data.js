// Small helpers shared by the pages and the player.

// 225 -> "3:45"
export const fmt = (s = 0) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`

// Groups songs by a field, e.g. groupBy(songs, 'album') -> [{ name: 'Album', list: [songs...] }, ...]
export const groupBy = (list, key) =>
  Object.entries(
    list.reduce((acc, s) => ((acc[s[key]] ||= []).push(s), acc), {})
  ).map(([name, list]) => ({ name, list }))
