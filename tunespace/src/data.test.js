// Grouping songs into artists and albums. Run with `npm test`.
import { it, expect } from 'vitest'
import { splitArtists, artistGroups, albumGroups } from './data'

const s = (id, artist, album, cover) => ({ id, title: `Song ${id}`, artist, album, cover })

it('splits singers', () => {
  expect(splitArtists('Sid Sriram, Shreya Ghoshal & Anirudh feat. Raja / Devi')).toEqual(['Sid Sriram', 'Shreya Ghoshal', 'Anirudh', 'Raja', 'Devi'])
  expect(splitArtists('A.R. Rahman')).toEqual(['A.R. Rahman'])
  expect(splitArtists('Shankar-Ehsaan-Loy')).toEqual(['Shankar-Ehsaan-Loy'])
  expect(splitArtists('Haricharan, haricharan')).toEqual(['Haricharan'])
})

it('a song with two singers appears under both', () => {
  const g = artistGroups([s(1, 'Sid Sriram, Shreya Ghoshal', 'X'), s(2, 'Sid Sriram', 'Y')])
  expect(g.map((a) => [a.name, a.list.map((x) => x.id)])).toEqual([['Shreya Ghoshal', [1]], ['Sid Sriram', [1, 2]]])
})

it('two different movies with the same album name stay apart', () => {
  const g = albumGroups([s(1, 'Haricharan', 'Hello', 'poster-telugu'), s(2, 'Sid Sriram', 'Hello', 'poster-telugu'), s(3, 'Arijit Singh', 'Hello', 'poster-hindi')])
  expect(g.map((a) => a.list.map((x) => x.id))).toEqual([[1, 2], [3]])
})

it('one album with two slightly different pictures is still one album when the singers overlap', () => {
  const g = albumGroups([s(1, 'Sid Sriram', 'Premam', 'site-a'), s(2, 'Sid Sriram, Chinmayi', 'Premam', 'site-b')])
  expect(g).toHaveLength(1)
  expect(g[0].list.map((x) => x.id)).toEqual([1, 2])
})

it('songs without a picture join the matching album', () => {
  const g = albumGroups([s(1, 'Haricharan', 'Hello', 'p1'), s(2, 'Arijit', 'Hello', 'p2'), s(3, 'Arijit', 'Hello', null), s(4, 'Nobody', 'Solo', null)])
  expect(g.map((a) => [a.name, a.list.map((x) => x.id)])).toEqual([['Hello', [1]], ['Hello', [2, 3]], ['Solo', [4]]])
})
