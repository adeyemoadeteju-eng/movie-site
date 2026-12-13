import test from 'node:test';
import assert from 'node:assert/strict';
import WebTorrent from 'webtorrent';
import { torrentIdentifierFromMagnet } from '../server/torrent-identifiers.js';
import { parseByteRange, mediaTypeForFilename } from '../server/http-range.js';
import { parseTorrentBatch } from '../src/utils/torrent-library.js';
import { organizeAnimeMedia } from '../src/utils/anime-media-organizer.js';

test('WebTorrent parses hexadecimal and base32 identifiers without crashing', async () => {
  const cases = [
    ['magnet:?xt=urn:btih:0123456789abcdef0123456789abcdef01234567', '0123456789abcdef0123456789abcdef01234567'],
    ['magnet:?xt=urn:btih:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', '0000000000000000000000000000000000000000']
  ];

  for (const [magnet, expectedHash] of cases) {
    const client = new WebTorrent({ dht: false, tracker: false });
    let torrent;
    try {
      const identifier = torrentIdentifierFromMagnet(magnet);
      assert.ok(identifier, 'magnet should produce a parsed identifier');
      torrent = client.add(identifier, { deselect: true });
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
      assert.equal(actualHash, expectedHash);
    } finally {
      if (torrent && !torrent.destroyed) torrent.destroy();
      await new Promise(resolve => client.destroy(resolve));
    }
  }
});


test('HTTP byte ranges support normal, open-ended, and suffix requests', () => {
  assert.deepEqual(parseByteRange('bytes=10-19', 100), { start: 10, end: 19 });
  assert.deepEqual(parseByteRange('bytes=90-', 100), { start: 90, end: 99 });
  assert.deepEqual(parseByteRange('bytes=-10', 100), { start: 90, end: 99 });
  assert.deepEqual(parseByteRange('bytes=0-999', 100), { start: 0, end: 99 });
  for (const value of ['bytes=-0', 'bytes=100-', 'bytes=20-10', 'bytes=1-2,4-5', 'items=0-2']) {
    assert.equal(parseByteRange(value, 100), null, value);
  }
  assert.equal(parseByteRange('bytes=0-1', 0), null);
});

test('stream MIME types follow video file extensions', () => {
  assert.equal(mediaTypeForFilename('clip.mp4'), 'video/mp4');
  assert.equal(mediaTypeForFilename('clip.webm'), 'video/webm');
  assert.equal(mediaTypeForFilename('clip.mkv'), 'video/x-matroska');
});

test('identical BTIH values deduplicate across base32 and hex, but language variants remain', () => {
  const zeroHex = 'magnet:?xt=urn:btih:0000000000000000000000000000000000000000&dn=Same+Title+ENG';
  const zeroBase32 = 'magnet:?xt=urn:btih:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa&dn=Same+Title+JPN';
  const english = 'magnet:?xt=urn:btih:0123456789abcdef0123456789abcdef01234567&dn=Show+S01E01+ENG';
  const japanese = 'magnet:?xt=urn:btih:1123456789abcdef0123456789abcdef01234567&dn=Show+S01E01+JPN';
  assert.deepEqual(parseTorrentBatch(zeroHex + '\n' + zeroBase32), [zeroHex]);
  assert.deepEqual(parseTorrentBatch(english + '\n' + japanese), [english, japanese]);
});

test('organizer groups a show while preserving English and Japanese file choices', () => {
  const groups = organizeAnimeMedia([
    {
      id: 'english',
      name: 'Sample Show S01E01 ENG',
      availability: 'online',
      organization: { title: 'Sample Show', languageHints: ['English'] },
      files: [{ index: 0, name: 'Sample Show S01E01.mkv', size: 1000 }]
    },
    {
      id: 'japanese',
      name: 'Sample Show S01E01 JPN',
      availability: 'online',
      organization: { title: 'Sample Show', languageHints: ['Japanese'] },
      files: [{ index: 0, name: 'Sample Show S01E01.mkv', size: 1100 }]
    }
  ]);
  assert.equal(groups.length, 1);
  assert.equal(groups[0].files.length, 2);
  assert.deepEqual(groups[0].files.map(file => file.languageHints[0]).sort(), ['English', 'Japanese']);
  assert.deepEqual(groups[0].files.map(file => file.torrentId).sort(), ['english', 'japanese']);
});
