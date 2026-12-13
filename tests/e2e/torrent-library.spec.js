import { test, expect } from '@playwright/test'
import { classifyAnimeFile, classifyTorrentSource, organizeAnimeMedia } from '../../src/utils/anime-media-organizer.js'
import { importTxtFilesSequentially } from '../../src/utils/txt-import.js'
import { findTorrentForMedia, normalizeTorrentSource, parseTorrentBatch } from '../../src/utils/torrent-library.js'
import { torrentIdentifierFromMagnet } from '../../server/torrent-identifiers.js'
import parseTorrent from 'parse-torrent'
import WebTorrent from 'webtorrent'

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


test('parses magnets pasted back-to-back with no spaces or line breaks', () => {
  const first = 'magnet:?xt=urn:btih:0123456789abcdef0123456789abcdef01234567&dn=One+Show+S01E01+ENG&tr=udp%3A%2F%2Ftracker.one%3A80%2Fannounce';
  const second = 'magnet:?xt=urn:btih:1123456789abcdef0123456789abcdef01234567&dn=Two+Show+S01E02+ENG&tr=udp%3A%2F%2Ftracker.two%3A80%2Fannounce';
  const third = 'magnet:?xt=urn:btih:2123456789abcdef0123456789abcdef01234567&dn=Three+Show+S01E03+ENG&tr=udp%3A%2F%2Ftracker.three%3A80%2Fannounce';

  expect(parseTorrentBatch(first + second + third)).toEqual([first, second, third]);
  expect(parseTorrentBatch(first + '\n' + second + '\r\n' + third)).toEqual([first, second, third]);
  expect(parseTorrentBatch(first + '\n' + first + '\n' + third)).toEqual([first, third]);
});


test('parses magnet links from text files with comments and adjacent entries', () => {
  const first = 'magnet:?xt=urn:btih:0123456789abcdef0123456789abcdef01234567&dn=First+Show+S01E01+ENG';
  const second = 'magnet:?xt=urn:btih:1123456789abcdef0123456789abcdef01234567&dn=Second+Show+S01E02+ENG';
  const textFile = [
    '# My private torrent list',
    'First release:',
    first,
    '',
    '- Second release: ' + second,
    'Notes: imported from a .txt file'
  ].join('\n');

  expect(parseTorrentBatch(textFile)).toEqual([first, second]);
  expect(parseTorrentBatch(first + second)).toEqual([first, second]);
});


test('TXT import continues saving every file after an availability request fails', async () => {
  const makeMagnet = number => 'magnet:?xt=urn:btih:' + number.toString(16).padStart(40, '0') + '&dn=Import+Series+S01E' + String(number).padStart(2, '0') + '+1080p';
  const files = [1, 2, 3].map(number => ({
    name: 'part-' + number + '.txt',
    text: async () => makeMagnet(number)
  }));
  const saved = [];
  let checkCalls = 0;
  const result = await importTxtFilesSequentially({
    files,
    queueSources: records => {
      const entries = records.map(record => ({ source: record.source }));
      saved.push(...entries);
      return { ok: true, added: entries, duplicates: [], rejected: 0, pending: entries };
    },
    checkEntries: async () => {
      checkCalls += 1;
      return false;
    }
  });

  expect(result).toMatchObject({
    added: 3,
    detected: 3,
    processedFiles: 3,
    stopped: false,
    availabilityPaused: true,
    availabilityFailureCount: 1
  });
  expect(checkCalls).toBe(1);
  expect(saved).toHaveLength(3);
});

test('builds safe WebTorrent identifiers for hexadecimal and base32 BTIH magnets', () => {
  const hexMagnet = 'magnet:?xt=urn:btih:0123456789abcdef0123456789abcdef01234567&tr=udp%3A%2F%2Ftracker.example%3A80';
  const hexIdentifier = torrentIdentifierFromMagnet(hexMagnet);
  expect(hexIdentifier?.infoHash).toBe('0123456789abcdef0123456789abcdef01234567');
  expect(hexIdentifier?.infoHashBuffer).toHaveLength(20);
  expect(hexIdentifier?.announce).toEqual(['udp://tracker.example:80']);

  // Base32 "a" repeated 32 times represents twenty zero bytes.
  const base32Identifier = torrentIdentifierFromMagnet('magnet:?xt=urn:btih:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa');
  expect(base32Identifier?.infoHash).toBe('0000000000000000000000000000000000000000');
  expect(base32Identifier?.infoHashBuffer).toHaveLength(20);
});


test('parse-torrent accepts normalized hexadecimal BTIH identifiers', async () => {
  const hexIdentifier = torrentIdentifierFromMagnet(
    'magnet:?xt=urn:btih:0123456789abcdef0123456789abcdef01234567&tr=udp%3A%2F%2Ftracker.example%3A80'
  );
  const base32Identifier = torrentIdentifierFromMagnet(
    'magnet:?xt=urn:btih:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'
  );

  const hexMagnet = 'magnet:?xt=urn:btih:0123456789abcdef0123456789abcdef01234567&tr=udp%3A%2F%2Ftracker.example%3A80';
  const base32Magnet = 'magnet:?xt=urn:btih:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
  const [hexParsed, base32Parsed] = await Promise.all([
    parseTorrent(hexMagnet),
    parseTorrent(base32Magnet)
  ]);

  expect(hexParsed.infoHash).toBe('0123456789abcdef0123456789abcdef01234567');
  expect(base32Parsed.infoHash).toBe('0000000000000000000000000000000000000000');
  expect(hexParsed.announce).toEqual(['udp://tracker.example:80']);
  expect(hexParsed.infoHashBuffer).toHaveLength(20);
  expect(base32Parsed.infoHashBuffer).toHaveLength(20);
  expect(Buffer.from(hexParsed.infoHashBuffer).toString('hex')).toBe(hexIdentifier.infoHash);
  expect(Buffer.from(base32Parsed.infoHashBuffer).toString('hex')).toBe(base32Identifier.infoHash);
  expect(base32Parsed.infoHash).toHaveLength(40);
});

test('WebTorrent accepts pre-parsed hexadecimal and base32 identifiers', async () => {
  const client = new WebTorrent({ dht: false, tracker: false });
  try {
    const cases = [
      ['magnet:?xt=urn:btih:0123456789abcdef0123456789abcdef01234567', '0123456789abcdef0123456789abcdef01234567'],
      ['magnet:?xt=urn:btih:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', '0000000000000000000000000000000000000000']
    ];

    for (const [magnet, expectedHash] of cases) {
      const identifier = torrentIdentifierFromMagnet(magnet);
      const torrent = client.add(identifier, { deselect: true });
      const actualHash = await new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('WebTorrent did not emit infoHash')), 5000);
        torrent.once('infoHash', hash => {
          clearTimeout(timer);
          resolve(hash);
        });
        torrent.once('error', error => {
          clearTimeout(timer);
          reject(error);
        });
      });
      expect(actualHash).toBe(expectedHash);
      torrent.destroy();
    }
  } finally {
    await new Promise(resolve => client.destroy(resolve));
  }
});

test('validates accepted magnet links', () => {
  const magnet = 'magnet:?xt=urn:btih:0123456789abcdef0123456789abcdef01234567&dn=Sample'

  expect(normalizeTorrentSource(magnet)).toBe(magnet)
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


test('episode Download selects the imported English torrent for that title and episode', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('aniorbit-torrent-library-v1', JSON.stringify([{
      id: 'library-sample-episode',
      name: 'Sample Anime S01E02 1080p ENG AAC',
      source: 'magnet:?xt=urn:btih:0123456789abcdef0123456789abcdef01234567&dn=Sample+Anime+S01E02+1080p+ENG+AAC',
      availability: 'online',
      peerCount: 2,
      connectedPeerCount: 2,
      checkedAt: new Date().toISOString(),
      files: [
        { index: 0, name: 'Sample Anime S01E01.mkv', size: 1200 },
        { index: 7, name: 'Sample Anime S01E02.mkv', size: 1400 }
      ],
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
  await page.locator('.ao-episode-download-row').filter({ hasText: 'EP 2' }).getByRole('button', { name: 'Download', exact: true }).click();
  await expect(page).toHaveURL(new RegExp('#/anime/123$'));
  await expect(page.locator('.ao-anime-torrent-message')).toContainText('Sign in to AniOrbit');

  const queued = await page.evaluate(() => {
    const entries = JSON.parse(localStorage.getItem('aniorbit-torrent-library-v1') || '[]');
    return entries.find(item => item.id === 'library-sample-episode');
  });
  expect(queued?.organization).toMatchObject({
    title: 'Sample Anime',
    animeId: '123',
    episode: 2,
    fileIndex: 7
  });
});

test('Downloads page restores the saved private catalogue', async ({ page }) => {
  const pageErrors = [];
  page.on('pageerror', error => pageErrors.push(error.message));
  await page.addInitScript(() => {
    localStorage.setItem('aniorbit-torrent-library-v1', JSON.stringify([{
      id: 'saved-library-item',
      name: 'Sample Anime S01E02 1080p ENG AAC',
      source: 'magnet:?xt=urn:btih:0123456789abcdef0123456789abcdef01234567&dn=Sample+Anime+S01E02+1080p+ENG+AAC',
      availability: 'no-peers',
      peerCount: 0,
      organization: {
        title: 'Sample Anime',
        mediaType: 'episode',
        episode: 2,
        languageHints: ['English']
      }
    }]));
  });
  await page.route('https://torrent-ntdm.onrender.com/healthz', route => route.fulfill({
    status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true })
  }));
  await page.goto('/movie-site/#/downloads');
  await expect(page.getByRole('heading', { name: 'Downloads' })).toBeVisible();
  await page.getByRole('button', { name: 'Manage saved releases' }).click();
  await expect(page.getByRole('heading', { name: 'Sample Anime' })).toBeVisible();
  await expect(page.getByText('Metadata found · no peers', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Check next 30' })).toBeEnabled();
  expect(pageErrors).toEqual([]);
});


test('TV detail page no longer crashes on the missing download-form setter and keeps downloads on the title page', async ({ page }) => {
  const pageErrors = [];
  page.on('pageerror', error => pageErrors.push(error.message));
  await page.route('**/api/tv/**', async route => {
    const url = new URL(route.request().url());
    if (url.pathname.endsWith('/tv/123')) {
      return route.fulfill({
        status: 200, contentType: 'application/json',
        body: JSON.stringify({
          id: 123, name: 'Sample TV Show', original_name: 'Sample TV Show',
          overview: 'A sample series.', poster_path: null, backdrop_path: null,
          first_air_date: '2025-01-01',
          seasons: [{ id: 1, season_number: 1, name: 'Season 1', episode_count: 2 }],
          genres: [], vote_average: 8
        })
      });
    }
    if (url.pathname.endsWith('/season/1')) {
      return route.fulfill({
        status: 200, contentType: 'application/json',
        body: JSON.stringify({ id: 1, season_number: 1, episodes: [{ id: 11, episode_number: 1, name: 'Pilot' }] })
      });
    }
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({}) });
  });
  await page.addInitScript(() => {
    localStorage.setItem('aniorbit-torrent-library-v1', JSON.stringify([{
      id: 'tv-sample-import',
      name: 'Sample TV Show S01E01 ENG',
      source: 'magnet:?xt=urn:btih:1123456789abcdef0123456789abcdef01234567&dn=Sample+TV+Show+S01E01+ENG',
      availability: 'unknown',
      peerCount: 0,
      organization: { title: 'Sample TV Show', season: 1, episode: 1, mediaType: 'episode', languageHints: ['English'] }
    }]));
  });
  await page.goto('/movie-site/#/tv/123');
  await expect(page.getByRole('heading', { name: 'Sample TV Show' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Download from library' })).toBeEnabled();
  await page.getByRole('button', { name: 'Download from library' }).click();
  await expect(page).toHaveURL(new RegExp('#/tv/123$'));
  await expect(page.getByText('Sign in to AniOrbit')).toBeVisible();
  expect(pageErrors).toEqual([]);
});

test('TXT import saves links without running availability checks automatically', async ({ page }) => {
  let peerCheckRequests = 0;
  await page.addInitScript(() => {
    localStorage.setItem('sb-uuvwwthkrkkrqjroitbh-auth-token', JSON.stringify({
      access_token: 'test-access-token', token_type: 'bearer', expires_in: 3600,
      expires_at: Math.floor(Date.now() / 1000) + 3600,
      refresh_token: 'test-refresh-token', user: { id: 'test-user', aud: 'authenticated', role: 'authenticated' }
    }));
  });
  await page.route('https://torrent-ntdm.onrender.com/healthz', route => route.fulfill({
    status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true })
  }));
  await page.route('https://torrent-ntdm.onrender.com/api/torrents/check', route => {
    peerCheckRequests += 1;
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ results: [] }) });
  });
  const magnet = 'magnet:?xt=urn:btih:0123456789abcdef0123456789abcdef01234567&dn=Import+Only+S01E01+ENG';
  await page.goto('/movie-site/#/downloads');
  await page.getByLabel('Add magnet text files').setInputFiles([
    { name: 'import-only.txt', mimeType: 'text/plain', buffer: Buffer.from(magnet) }
  ]);
  await expect(page.getByRole('status').filter({ hasText: 'TXT import: 1/1 files processed' })).toContainText('1 new magnets added');
  expect(peerCheckRequests).toBe(0);
});

test('Downloads page imports multiple TXT files sequentially and limits each file to 30 magnets', async ({ page }) => {
  await page.route('https://torrent-ntdm.onrender.com/healthz', route => route.fulfill({
    status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true })
  }));
  const makeMagnet = number => 'magnet:?xt=urn:btih:' + number.toString(16).padStart(40, '0') + '&dn=TXT+Anime+S01E' + String(number).padStart(2, '0') + '+1080p+ENG';
  const firstFileMagnets = Array.from({ length: 31 }, (_, index) => makeMagnet(index + 1));
  const secondFileMagnets = [makeMagnet(80), makeMagnet(81)];
  await page.goto('/movie-site/#/downloads');
  await page.getByLabel('Add magnet text files').setInputFiles([
    { name: 'part-01.txt', mimeType: 'text/plain', buffer: Buffer.from(firstFileMagnets.join('\\n')) },
    { name: 'part-02.txt', mimeType: 'text/plain', buffer: Buffer.from(secondFileMagnets.join('\\n')) }
  ]);
  await page.getByRole('button', { name: 'Manage saved releases' }).click();
  await expect(page.locator('.ao-download-item')).toHaveCount(32);
  await expect(page.getByRole('status').filter({ hasText: 'TXT import: 2/2 files processed' })).toContainText('1 extra magnet skipped');
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('aniorbit-torrent-library-v1') || '[]'));
  expect(saved).toHaveLength(32);
  expect(saved.some(item => item.source.includes('dn=TXT+Anime+S01E31'))).toBe(false);
  expect(saved.some(item => item.source.includes('dn=TXT+Anime+S01E80'))).toBe(true);
});

test('Downloads page refuses more than 100 TXT files in one import', async ({ page }) => {
  await page.route('https://torrent-ntdm.onrender.com/healthz', route => route.fulfill({
    status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true })
  }));
  await page.goto('/movie-site/#/downloads');
  const files = Array.from({ length: 101 }, (_, index) => ({
    name: 'list-' + index + '.txt', mimeType: 'text/plain', buffer: Buffer.from('')
  }));
  await page.getByLabel('Add magnet text files').setInputFiles(files);
  await expect(page.getByRole('status')).toContainText('maximum of 100 .txt files');
  await expect(page.locator('.ao-download-item')).toHaveCount(0);
});

test('organized episode files each have their own Download and Play buttons', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('aniorbit-torrent-library-v1', JSON.stringify([{
      id: 'organized-season-pack',
      name: 'Sample Anime complete season ENG',
      source: 'magnet:?xt=urn:btih:0123456789abcdef0123456789abcdef01234567&dn=Sample+Anime+complete+season+ENG',
      availability: 'online',
      peerCount: 3,
      files: [
        { index: 0, name: 'Sample Anime S01E01.mkv', size: 1200 },
        { index: 7, name: 'Sample Anime S01E07.mkv', size: 1400 }
      ],
      organization: { title: 'Sample Anime', mediaType: 'collection', languageHints: ['English'] }
    }]));
  });
  await page.route('https://torrent-ntdm.onrender.com/healthz', route => route.fulfill({
    status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true })
  }));
  await page.goto('/movie-site/#/downloads');
  await page.getByRole('button', { name: 'Show video files' }).click();
  const rows = page.locator('.ao-download-media-row');
  await expect(rows).toHaveCount(2);
  for (let index = 0; index < 2; index += 1) {
    await expect(rows.nth(index).getByRole('button', { name: 'Download' })).toBeEnabled();
    await expect(rows.nth(index).getByRole('button', { name: 'Play' })).toBeEnabled();
  }
});

test('episode download button appears for a saved match without checking peers on page load', async ({ page }) => {
  const magnet = 'magnet:?xt=urn:btih:0123456789abcdef0123456789abcdef01234567&dn=Sample+Anime+S01E02+1080p+ENG+AAC';
  await page.addInitScript((source) => {
    localStorage.setItem('aniorbit-torrent-library-v1', JSON.stringify([{
      id: 'peer-gated-episode',
      name: 'Sample Anime S01E02 1080p ENG AAC',
      source,
      availability: 'no-peers',
      peerCount: 0,
      organization: {
        title: 'Sample Anime',
        season: 1,
        episode: 2,
        mediaType: 'episode',
        languageHints: ['English']
      }
    }]));
  }, magnet);

  await page.route('**/anime-api-jqpp.onrender.com/**', async route => {
    const url = new URL(route.request().url());
    let body = {};
    if (url.pathname === '/anime/info/123') {
      body = {
        id: 123, idMal: 456,
        title: { english: 'Sample Anime', romaji: 'Sample Anime' },
        format: 'TV', episodes: 2, seasonYear: 2025, status: 'FINISHED',
        genres: ['Adventure'], studios: { nodes: [] },
        coverImage: { extraLarge: '', large: '' },
        recommendations: { nodes: [] }, relations: { edges: [] }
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
  await expect(page.getByRole('button', { name: 'Download', exact: true })).toHaveCount(1);
  await expect(page.getByText('Waiting for peers')).toHaveCount(0);

  await page.evaluate(() => {
    const items = JSON.parse(localStorage.getItem('aniorbit-torrent-library-v1') || '[]');
    items[0].availability = 'online';
    items[0].peerCount = 3;
    items[0].connectedPeerCount = 3;
    items[0].checkedAt = new Date().toISOString();
    localStorage.setItem('aniorbit-torrent-library-v1', JSON.stringify(items));
    window.dispatchEvent(new Event('aniorbit-torrent-library-change'));
  });

  await expect(page.getByRole('button', { name: 'Download', exact: true })).toBeVisible();
});

test('catalogue search renders cards without scanning the saved torrent library', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('aniorbit-torrent-library-v1', JSON.stringify([{
      id: 'search-ready-release',
      name: 'Sample Anime S01E02 1080p ENG AAC',
      source: 'magnet:?xt=urn:btih:0123456789abcdef0123456789abcdef01234567&dn=Sample+Anime+S01E02+1080p+ENG+AAC',
      availability: 'online',
      peerCount: 4,
      connectedPeerCount: 4,
      checkedAt: new Date().toISOString(),
      organization: { title: 'Sample Anime', mediaType: 'episode', episode: 2, languageHints: ['English'] }
    }]));
  });

  await page.route('**/anime-api-jqpp.onrender.com/**', async route => {
    const url = new URL(route.request().url());
    if (url.pathname === '/anime/search') {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          results: [{
            id: 123,
            title: { english: 'Sample Anime', romaji: 'Sample Anime' },
            format: 'TV',
            seasonYear: 2025,
            meanScore: 82,
            coverImage: { extraLarge: '', large: '' }
          }]
        })
      });
    }
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({}) });
  });

  await page.goto('/movie-site/');
  await page.getByRole('searchbox', { name: 'Search Anime' }).fill('Sample Anime');
  await page.getByRole('button', { name: 'Search' }).click();
  await expect(page.getByRole('heading', { name: 'Results for “Sample Anime”' })).toBeVisible();
  await expect(page.getByRole('link', { name: '↓ Download available' })).toHaveCount(0);
});


test('episode matcher safely distinguishes a missing episode from a matching release without peers', () => {
  const libraryItems = [{
    id: 'single-episode-release',
    name: 'Sample Anime S01E02 1080p ENG AAC',
    source: 'magnet:?xt=urn:btih:0123456789abcdef0123456789abcdef01234567&dn=Sample+Anime+S01E02+1080p+ENG+AAC',
    availability: 'no-peers',
    peerCount: 0,
    organization: {
      title: 'Sample Anime',
      season: 1,
      episode: 2,
      mediaType: 'episode',
      languageHints: ['English']
    }
  }];

  const missingEpisode = findTorrentForMedia({
    titles: ['Sample Anime'],
    episode: 1,
    mediaType: 'episode',
    requireEnglish: true,
    requirePeers: true,
    libraryItems
  });
  expect(missingEpisode.status).toBe('wrong-episode');

  const waitingForPeers = findTorrentForMedia({
    titles: ['Sample Anime'],
    episode: 2,
    mediaType: 'episode',
    requireEnglish: true,
    requirePeers: true,
    libraryItems
  });
  expect(waitingForPeers.status).toBe('no-peers');
});
