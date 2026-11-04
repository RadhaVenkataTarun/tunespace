// Forgiving search: finds songs by one word, a partial word, a spelling mistake or a sound-alike spelling
// (for example "veeja" finds "Veezha", "nayk" finds "Nayak"). No libraries needed.

const strip = (s) => String(s ?? '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
export const words = (s) => strip(s).replace(/[^\p{L}\p{N}\s]/gu, ' ').split(/\s+/).filter(Boolean)

// Common spelling variants of Indian-language names sound the same: ee/i/e, aa/a, w/v, z/j, th/t, and so on.
export const sound = (w) =>
  w.replace(/ph/g, 'f').replace(/zh/g, 'j').replace(/(th|dh|kh|gh|bh|ch|sh)/g, (m) => m[0])
    .replace(/z/g, 'j').replace(/w/g, 'v').replace(/q/g, 'k').replace(/c/g, 'k').replace(/x/g, 'ks')
    .replace(/[ey]/g, 'i').replace(/o/g, 'u').replace(/(.)\1+/g, '$1')

// Edit distance that also counts swapped neighbours (like "naayka") as one mistake. Stops early past `max`.
export function dist(a, b, max = 2) {
  if (Math.abs(a.length - b.length) > max) return max + 1
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)])
  for (let j = 1; j <= b.length; j++) d[0][j] = j
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      const c = a[i - 1] === b[j - 1] ? 0 : 1
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + c)
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1)
    }
  }
  return d[a.length][b.length]
}

const allowed = (n) => (n <= 3 ? 0 : n <= 6 ? 1 : 2)

// How well the typed word `t` matches the real word `w`, from 0 (no) to 1 (exact).
export function tokenScore(t, w) {
  if (t === w) return 1
  if (w.startsWith(t)) return t.length >= 2 ? 0.92 : 0.5
  if (t.length >= 3 && w.includes(t)) return 0.75
  let best = 0
  const e = allowed(t.length)
  if (e) {
    const d = dist(t, w, e)
    if (d <= e) best = 0.85 - 0.12 * d
    if (w.length > t.length) {
      const dp = dist(t, w.slice(0, t.length), e) // a mistake while still typing the word
      if (dp <= e) best = Math.max(best, 0.8 - 0.12 * dp)
    }
  }
  const st = sound(t), sw = sound(w)
  if (st === sw) best = Math.max(best, 0.88)
  else if (st.length >= 2 && sw.startsWith(st)) best = Math.max(best, 0.8)
  else {
    const e2 = allowed(st.length)
    if (e2 && dist(st, sw, e2) <= e2) best = Math.max(best, 0.7)
  }
  return best
}

// Average best match of every typed word against a list of real words (plus the words joined together,
// so "veezhaveera" still finds "Veezha Veera").
function textScore(qt, ws) {
  if (!ws.length) return 0
  const pool = ws.length > 1 ? [...ws, ws.join('')] : ws
  let sum = 0
  for (const t of qt) sum += Math.max(0, ...pool.map((w) => tokenScore(t, w)))
  return sum / qt.length
}

const cache = new WeakMap()
const prepared = (s) => {
  if (!cache.has(s)) cache.set(s, { title: words(s.title), artist: words(s.artist), album: words(s.album), genre: words(s.genre) })
  return cache.get(s)
}
const WEIGHT = { title: 1, album: 0.9, artist: 0.85, genre: 0.5 }

function scoreSong(qt, joinedQ, s) {
  const f = prepared(s)
  let sum = 0
  for (const t of qt) {
    let best = 0
    for (const [field, weight] of Object.entries(WEIGHT)) {
      const pool = f[field].length > 1 ? [...f[field], f[field].join('')] : f[field]
      for (const w of pool) best = Math.max(best, weight * tokenScore(t, w))
    }
    sum += best
  }
  let score = sum / qt.length
  const title = f.title.join('')
  if (joinedQ.length >= 3 && title.includes(joinedQ)) score += 0.3
  if (joinedQ.length >= 2 && title.startsWith(joinedQ)) score += 0.2
  return score
}

const THRESHOLD = 0.3

// Returns { songs, albums, artists } best match first. Empty search gives empty results.
export function searchLibrary(songs, query) {
  const qt = words(query)
  if (!qt.length) return { songs: [], albums: [], artists: [] }
  const joinedQ = qt.join('')

  const scored = songs.map((s) => ({ s, score: scoreSong(qt, joinedQ, s) })).filter((r) => r.score >= THRESHOLD)
  scored.sort((a, b) => b.score - a.score || a.s.title.localeCompare(b.s.title))
  const cut = Math.max(THRESHOLD, (scored[0]?.score ?? 0) * 0.45) // hide weak matches when there is a strong one

  const group = (names) => {
    const map = new Map()
    for (const s of songs) for (const name of names(s)) (map.get(name) ?? map.set(name, []).get(name)).push(s)
    return [...map].map(([name, list]) => ({ name, list, score: textScore(qt, words(name)) }))
      .filter((g) => g.score >= 0.6).sort((a, b) => b.score - a.score).slice(0, 10)
  }
  return {
    songs: scored.filter((r) => r.score >= cut).map((r) => r.s),
    albums: group((s) => [s.album]),
    artists: group((s) => String(s.artist).split(/\s*(?:,|&|;|\bfeat\.?\b)\s*/i).filter(Boolean)),
  }
}
