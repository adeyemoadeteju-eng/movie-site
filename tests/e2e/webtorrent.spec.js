import { test, expect } from '@playwright/test'
import { classifyAnimeFile, organizeAnimeMedia } from '../../src/utils/anime-media-organizer.js'
import { normalizeTorrentSource } from '../../src/utils/webtorrent-handoff.js'

test('recognizes common anime episode filename formats', () => {
  expect(classifyAnimeFile('[SubsPlease] Frieren - 02 (1080p).mkv')).toMatchObject({
    title: 'Frieren',
    season: null,
    episode: 2
  })

  expect(classifyAnimeFile('The.Apprentice.S02E03.1080p.WEB-DL.mkv')).toMatchObject({
    title: 'The Apprentice',
    season: 2,
    episode: 3
  })

  expect(classifyAnimeFile('Demon.Slayer.1x07.HEVC.mp4')).toMatchObject({
    title: 'Demon Slayer',
    season: 1,
    episode: 7
  })

  expect(classifyAnimeFile('Show/Ep 09.mkv')).toMatchObject({
    title: 'Show',
    episode: 9
  })
})

test('groups matching episode files under one anime title and sorts episodes', () => {
  const groups = organizeAnimeMedia([
    {
      id: 'torrent-frieren',
      name: 'Frieren',
      status: 'Complete',
      progress: 100,
      files: [
        { index: 0, name: '[SubsPlease] Frieren - 02 (1080p).mkv', size: 2000 },
        { index: 1, name: '[SubsPlease] Frieren - 01 (1080p).mkv', size: 1900 }
      ]
    }
  ])

  expect(groups).toHaveLength(1)
  expect(groups[0].title).toBe('Frieren')
  expect(groups[0].files.map(file => file.episode)).toEqual([1, 2])
  expect(groups[0].files[0].torrentId).toBe('torrent-frieren')
})


test('validates browser torrent handoff links', () => {
  const magnet = 'magnet:?xt=urn:btih:0123456789abcdef0123456789abcdef01234567&dn=Sample'
  const torrentFile = 'https://downloads.example.test/sample.torrent'

  expect(normalizeTorrentSource(magnet)).toBe(magnet)
  expect(normalizeTorrentSource(torrentFile)).toBe(torrentFile)
  expect(normalizeTorrentSource('http://downloads.example.test/sample.torrent')).toBe('')
  expect(normalizeTorrentSource('magnet:?dn=missing-hash')).toBe('')
})

test('uses attached anime context when the torrent filename has no episode title', () => {
  const groups = organizeAnimeMedia([{
    id: 'torrent-context',
    name: 'random-release-name',
    organization: { title: 'Frieren', season: 1, episode: 5 },
    files: [{ index: 0, name: 'episode-file.mkv', size: 1024 }]
  }])

  expect(groups).toHaveLength(1)
  expect(groups[0].title).toBe('Frieren')
  expect(groups[0].files[0]).toMatchObject({
    season: 1,
    episode: 5,
    confidence: 'attached'
  })
})

test('WebTorrent route starts, supports WebRTC and restores a saved queue', async ({ page }) => {
  const pageErrors = []
  page.on('pageerror', error => pageErrors.push(error.message))

  await page.addInitScript(() => {
    localStorage.setItem('aniorbit-webtorrent-queue-v1', JSON.stringify([
      {
        id: 'smoke-persisted-torrent',
        name: 'Persisted queue smoke test',
        source: 'magnet:?xt=urn:btih:0000000000000000000000000000000000000000&dn=Persisted%20queue%20smoke%20test'
      }
    ]))
  })

  await page.goto('/movie-site/#/webtorrent')

  await expect(page.getByRole('heading', { name: 'WebTorrent' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Add public samples' })).toBeEnabled({
    timeout: 30000
  })
  await expect(page.getByText('Persisted queue smoke test')).toBeVisible()

  expect(pageErrors).toEqual([])
})
