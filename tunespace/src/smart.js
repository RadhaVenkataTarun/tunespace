import { useEffect, useState } from 'react'
import { api } from './api'

// Playlists that fill themselves, worked out by the server from your listening history.
export const SMART = {
  'on-repeat': { key: 'on_repeat', title: 'On repeat', sub: 'Your most played songs of the last 30 days', empty: 'Songs you play at least twice within 30 days show up here.' },
  forgotten: { key: 'forgotten', title: 'Forgotten favourites', sub: 'Liked or often-played songs you have not played for 60 days', empty: 'Nothing forgotten yet. This fills as your listening history grows.' },
  'never-played': { key: 'never_played', title: 'Never played', sub: 'Songs you have not listened to yet (newest first)', empty: 'You have listened to every song. Nice.' },
}
const KEY = 'tunespace_smart'

export function useSmart(online) {
  const [lists, setLists] = useState(() => { try { return JSON.parse(localStorage.getItem(KEY)) } catch { return null } })
  useEffect(() => {
    if (online === false) return
    api.get('/smart').then((l) => { setLists(l); try { localStorage.setItem(KEY, JSON.stringify(l)) } catch {} }).catch(() => {})
  }, [online])
  return lists
}
