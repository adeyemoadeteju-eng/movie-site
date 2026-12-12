import { test, expect } from '@playwright/test'
import { classifyAnimeFile, classifyTorrentSource, organizeAnimeMedia } from '../../src/utils/anime-media-organizer.js'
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

test('classifies bulk magnet display names into title, movie, episode and language hints', () => {
  const movie = classifyTorrentSource('magnet:?xt=urn:btih:0123456789abcdef0123456789abcdef01234567&dn=Suicide+Squad+-+Un+inferno+da+scontare+%282018%29+1080p+H264+ITA+AAC+DTS+5.1+ENG+AAC+5.1+SUB+ITA+ENG');
  expect(movie).toMatchObject({
    title: 'Suicide Squad - Un inferno da scontare',
    mediaType: 'movie',
    year: 2018,
    audioLanguages: ['English', 'Italian'],
    subtitleLanguages: ['English', 'Italian']
  });

  const episode = classifyTorrentSource('magnet:?xt=urn:btih:1123456789abcdef0123456789abcdef01234567&dn=BLEACH.Thousand.Year.Blood.War.S17E48.THE.END.TWO.WORLD.1080p.DSNP.WEB-DL.ENG.ITA.JAP.H264');
  expect(episode).toMatchObject({
    title: 'BLEACH Thousand Year Blood War',
    mediaType: 'episode',
    season: 17,
    episode: 48,
    audioLanguages: ['English', 'Italian', 'Japanese']
  });

  const collection = classifyTorrentSource('magnet:?xt=urn:btih:2123456789abcdef0123456789abcdef01234567&dn=%5BDB%5D+Durarara%21%21x2+Shou+%2B+OVA+%5BDual+Audio+10bit+BD1080p%5D%5BHEVC-x265%5D');
  expect(collection).toMatchObject({
    title: 'Durarara!!x2 Shou + OVA',
    mediaType: 'collection',
    dualAudioMentioned: true
  });
});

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


test('anime episode magnet links carry the correct title and episode into AniOrbit', async ({ page }) => {
  await page.route('**/anime-api-jqpp.onrender.com/**', async route => {
    const url = new URL(route.request().url());
    let body = {};

    if (url.pathname === '/anime/info/123') {
      body = {
        id: 123,
        idMal: 456,
        title: { english: 'Sample Anime', romaji: 'Sample Anime' },
        format: 'TV',
        episodes: 2,
        seasonYear: 2025,
        status: 'FINISHED',
        genres: ['Adventure'],
        studios: { nodes: [] },
        coverImage: { extraLarge: '', large: '' },
        recommendations: { nodes: [] },
        relations: { edges: [] }
      };
    } else if (url.pathname === '/anime/episodes/123') {
      body = {
        providers: {
          sample: {
            episodes: {
              sub: [{ number: 1, title: 'Pilot' }, { number: 2, title: 'Second Episode' }],
              dub: []
            }
          }
        }
      };
    } else if (url.pathname === '/anime/anime/123/characters') {
      body = { characters: [] };
    } else if (url.pathname === '/anime/dub-finder/123') {
      body = { status: 'no_listings', providers: [] };
    } else {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({})
      });
    }

    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(body)
    });
  });

  await page.goto('/movie-site/#/anime/123');
  await expect(page.getByRole('heading', { name: 'Sample Anime' })).toBeVisible();

  await page.getByRole('button', { name: '+ Add torrent link' }).click();
  await page.getByLabel('Episode number').fill('2');
  const magnet = 'magnet:?xt=urn:btih:abcdef0123456789abcdef0123456789abcdef01&dn=Sample%20Episode';
  await page.getByLabel('Magnet or HTTPS .torrent URL').fill(magnet);
  await page.getByLabel('Label (optional)').fill('Episode 2 · 1080p');
  await page.getByRole('button', { name: 'Save to episode' }).click();

  await expect(page.getByText('Episode 2', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Download in AniOrbit' }).click();

  const queued = await page.evaluate(() => {
    const items = JSON.parse(localStorage.getItem('aniorbit-webtorrent-queue-v1') || '[]');
    return items.find(item => item.source.includes('abcdef0123456789abcdef0123456789abcdef01'));
  });

  expect(queued?.organization).toMatchObject({
    title: 'Sample Anime',
    animeId: '123',
    episode: 2
  });
});

test('episode Download selects the imported English torrent for that title and episode', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('aniorbit-webtorrent-queue-v1', JSON.stringify([{
      id: 'library-sample-episode',
      name: 'Sample Anime S01E02 1080p ENG AAC',
      source: 'magnet:?xt=urn:btih:0123456789abcdef0123456789abcdef01234567&dn=Sample+Anime+S01E02+1080p+ENG+AAC',
      availability: 'checking',
      organization: {
        title: 'Sample Anime',
        season: 1,
        episode: 2,
        mediaType: 'episode',
        audioLanguages: ['English']
      }
    }]));
  });

  await page.route('**/anime-api-jqpp.onrender.com/**', async route => {
    const url = new URL(route.request().url());
    let body = {};
    if (url.pathname === '/anime/info/123') {
      body = {
        id: 123,
        idMal: 456,
        title: { english: 'Sample Anime', romaji: 'Sample Anime' },
        format: 'TV',
        episodes: 2,
        seasonYear: 2025,
        status: 'FINISHED',
        genres: ['Adventure'],
        studios: { nodes: [] },
        coverImage: { extraLarge: '', large: '' },
        recommendations: { nodes: [] },
        relations: { edges: [] }
      };
    } else if (url.pathname === '/anime/episodes/123') {
      body = { providers: { sample: { episodes: { sub: [{ number: 1, title: 'Pilot' }, { number: 2, title: 'Second Episode' }], dub: [] } } } };
    } else if (url.pathname === '/anime/anime/123/characters') {
      body = { characters: [] };
    } else if (url.pathname === '/anime/dub-finder/123') {
      body = { status: 'no_listings', providers: [] };
    }
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
  });

  await page.goto('/movie-site/#/anime/123');
  await expect(page.getByRole('heading', { name: 'Sample Anime' })).toBeVisible();
  await page.getByRole('button', { name: 'Download', exact: true }).nth(1).click();
  await expect(page).toHaveURL(/#\/webtorrent\?autodownload=/);

  const queued = await page.evaluate(() => {
    const entries = JSON.parse(localStorage.getItem('aniorbit-webtorrent-queue-v1') || '[]');
    return entries.find(item => item.id === 'library-sample-episode');
  });
  expect(queued?.organization).toMatchObject({
    title: 'Sample Anime',
    animeId: '123',
    episode: 2
  });
});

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
