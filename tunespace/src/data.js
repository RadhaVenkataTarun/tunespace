// Small helpers shared by the pages and the player.

// 225 -> "3:45"
export const fmt = (s = 0) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`

// ---------- Artists and albums ----------

// "Sid Sriram, Shreya Ghoshal & Anirudh feat. X" -> ['Sid Sriram', 'Shreya Ghoshal', 'Anirudh', 'X']
export const splitArtists = (text = '') => {
  const seen = new Map()
  for (const part of String(text).split(/\s*(?:,|&|\/|;|\bfeat\.?(?=\s)|\bft\.?(?=\s)|\bfeaturing\b)\s*/i)) {
    const name = part.trim()
    if (name && !seen.has(name.toLowerCase())) seen.set(name.toLowerCase(), name)
  }
  return [...seen.values()]
}

// One entry per singer; a song with two singers appears under both. Sorted by name.
export const artistGroups = (songs) => {
  const by = new Map()
  for (const s of songs) {
    for (const name of splitArtists(s.artist)) {
      const k = name.toLowerCase()
      if (!by.has(k)) by.set(k, { name, list: [] })
      by.get(k).list.push(s)
    }
  }
  return [...by.values()].sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }))
}

// Albums: same name AND the same picture (songs of one movie share one picture file, so two different movies with
// the same name stay apart). Groups of the same name that share a singer are one album after all (the same album
// downloaded from two sites can have slightly different pictures). Songs without a picture join a matching group.
export const albumGroups = (songs) => {
  const byName = new Map()
  for (const s of songs) {
    const k = (s.album || '').trim().toLowerCase()
    if (!byName.has(k)) byName.set(k, [])
    byName.get(k).push(s)
  }
  const out = []
  for (const list of byName.values()) {
    const groups = []
    const singers = (g) => new Set(g.list.flatMap((s) => splitArtists(s.artist).map((a) => a.toLowerCase())))
    for (const s of list.filter((x) => x.cover)) {
      const g = groups.find((x) => x.covers.has(s.cover))
      if (g) g.list.push(s)
      else groups.push({ covers: new Set([s.cover]), list: [s] })
    }
    for (let i = 0; i < groups.length; i++) { // merge groups that share a singer
      for (let j = groups.length - 1; j > i; j--) {
        const a = singers(groups[i])
        if ([...singers(groups[j])].some((x) => a.has(x))) {
          groups[i].list.push(...groups[j].list); groups[j].covers.forEach((c) => groups[i].covers.add(c)); groups.splice(j, 1)
        }
      }
    }
    for (const s of list.filter((x) => !x.cover)) {
      const mine = new Set(splitArtists(s.artist).map((a) => a.toLowerCase()))
      const g = groups.find((x) => [...singers(x)].some((a) => mine.has(a))) || groups.sort((a, b) => b.list.length - a.list.length)[0]
      if (g) g.list.push(s)
      else groups.push({ covers: new Set(), list: [s] })
    }
    for (const g of groups) {
      const first = g.list[0]
      out.push({ name: first.album, key: `${first.album}|${[...g.covers][0] || ''}`, list: g.list, cover: [...g.covers][0] || null, artist: first.artist })
    }
  }
  return out.sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }))
}
