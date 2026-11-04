// Preview data for Phase 1. Replaced by the real library (FastAPI + database) in Phase 4.
export const songs = [
  { id: 1, title: 'Midnight Drive', artist: 'Neon Harbor', album: 'After Hours', genre: 'Synthwave', dur: 214, hue: 265 },
  { id: 2, title: 'City Rain', artist: 'Neon Harbor', album: 'After Hours', genre: 'Synthwave', dur: 187, hue: 255 },
  { id: 3, title: 'Last Train Home', artist: 'Neon Harbor', album: 'After Hours', genre: 'Synthwave', dur: 242, hue: 280 },
  { id: 4, title: 'Paper Boats', artist: 'Lila Rowe', album: 'Paper Boats', genre: 'Indie', dur: 198, hue: 185 },
  { id: 5, title: 'Porch Light', artist: 'Lila Rowe', album: 'Paper Boats', genre: 'Indie', dur: 226, hue: 175 },
  { id: 6, title: 'Slow Orange', artist: 'Lila Rowe', album: 'Paper Boats', genre: 'Indie', dur: 205, hue: 195 },
  { id: 7, title: 'Chai at 4 AM', artist: 'Ravi Kale', album: 'Monsoon Tapes', genre: 'Lo-fi', dur: 156, hue: 25 },
  { id: 8, title: 'Window Seat', artist: 'Ravi Kale', album: 'Monsoon Tapes', genre: 'Lo-fi', dur: 171, hue: 35 },
  { id: 9, title: 'Golden Hour', artist: 'Sunny Okoye', album: 'Golden Hour', genre: 'Pop', dur: 193, hue: 335 },
  { id: 10, title: 'Say It Louder', artist: 'Sunny Okoye', album: 'Golden Hour', genre: 'Pop', dur: 208, hue: 345 },
]

export const playlists = [
  { id: 1, name: 'Late Night Focus', ids: [1, 2, 7, 8] },
  { id: 2, name: 'Morning Commute', ids: [4, 5, 9, 10] },
  { id: 3, name: 'Rainy Day', ids: [2, 6, 7] },
]

export const recent = [4, 1, 9, 7, 2, 10]

export const fmt = (s) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
export const byId = (id) => songs.find((s) => s.id === id)
export const groupBy = (list, key) =>
  Object.entries(
    list.reduce((acc, s) => ((acc[s[key]] ||= []).push(s), acc), {})
  ).map(([name, list]) => ({ name, list }))
