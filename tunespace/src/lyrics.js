import { api } from './api'

// "[01:23.45] words" lines -> [{ t: 83.45, line: 'words' }], in time order. Plain text -> [].
export function parseLrc(text) {
  const out = []
  for (const raw of (text || '').split(/\r?\n/)) {
    const times = [...raw.matchAll(/\[(\d{1,3}):(\d{2})(?:[.:](\d{1,3}))?\]/g)]
    if (!times.length) continue
    const line = raw.replace(/\[[^\]]*\]/g, '').trim()
    for (const m of times) out.push({ t: +m[1] * 60 + +m[2] + (m[3] ? +`0.${m[3]}` : 0), line })
  }
  return out.sort((a, b) => a.t - b.t)
}

// Index of the line being sung at `time` (-1 before the first line).
export const lineAt = (lines, time) => {
  let i = -1
  for (let k = 0; k < lines.length && lines[k].t <= time + 0.25; k++) i = k
  return i
}

// Lyrics are remembered on this device too (the last 300 songs), so they show without internet.
const KEY = 'tunespace_lyrics'
const kept = () => { try { return JSON.parse(localStorage.getItem(KEY)) || {} } catch { return {} } }
const keep = (id, data) => {
  try {
    const all = kept()
    all[id] = { ...data, at: Date.now() }
    const ids = Object.keys(all).sort((a, b) => all[b].at - all[a].at)
    for (const old of ids.slice(300)) delete all[old]
    localStorage.setItem(KEY, JSON.stringify(all))
  } catch {}
}
export const lyricsOnDevice = (id) => kept()[id] || null

export async function loadLyrics(id, refresh = false) {
  try {
    const data = await api.get(`/songs/${id}/lyrics${refresh ? '?refresh=true' : ''}`)
    if (data.source !== 'error') keep(id, data)
    return data
  } catch (e) {
    return lyricsOnDevice(id) || { synced: null, plain: null, source: 'error' }
  }
}

export async function saveLyrics(id, text) {
  const data = await api.putJson(`/songs/${id}/lyrics`, { text })
  keep(id, data)
  return data
}
